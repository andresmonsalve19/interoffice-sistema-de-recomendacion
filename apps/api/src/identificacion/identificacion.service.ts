import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ClientePrisma, TipoCliente, TipoDocumento } from '@interoffice/db';
import {
  enmascararCorreo,
  type EstadoIdentificacion,
  MAX_INTENTOS_CODIGO,
  type SesionCliente,
  VERSION_HABEAS_DATA,
  VIGENCIA_CODIGO_MS,
} from '@interoffice/shared';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { nuevoToken, sha256 } from '../auth-admin/codigos.js';
import { codigoPrisma, sqlstateCrudo } from '../comun/bd.js';
import { ErrorApi } from '../comun/error-api.js';
import { SesionClienteService } from '../sesion-cliente/sesion-cliente.service.js';
import { PRISMA, RELOJ, type Reloj } from '../configuracion.js';
import type { EnviadorCorreo } from './correo.js';
import { type Huellas, nuevoCodigo } from './huellas.js';
import { agruparIp } from './ip.js';
import { Limitador, REGLAS } from './limitador.js';
import { CORREO, HUELLAS, TURNSTILE } from './tokens.js';
import type { AccionTurnstile, VerificadorTurnstile } from './turnstile.js';

/**
 * Vigencia absoluta de la sesión del cliente. Provisional (context/12 B32): docs/03 no la fija;
 * la del admin es de 8 horas.
 */
export const VIGENCIA_SESION_MS = 12 * 60 * 60_000;

/** De quién viene la solicitud: su IP y el token de la cookie, si trae uno. */
export interface Contexto {
  ip: string;
  token: string | null;
}

/** Qué hace el controlador con la cookie: ponerla, borrarla o dejarla. */
export type Galleta = { token: string; segundos: number } | 'borrar' | null;

export interface Resultado<T> {
  respuesta: T;
  galleta: Galleta;
}

/** Una sesión viva (ni cerrada ni vencida), sin revisar su coherencia. Para la identificación. */
interface SesionVigente {
  id: string;
  clientId: string | null;
  priceListId: string;
  otpVerificadoAt: Date | null;
}

export interface Identificacion {
  tipoDoc: TipoDocumento;
  documento: string;
}

export interface Registro extends Identificacion {
  tipo: TipoCliente;
  dv: number | null;
  nombre: string;
  correo: string;
}

type Consultas = Pick<ClientePrisma, 'clientSession' | 'priceList'>;
type Transaccion = Pick<
  ClientePrisma,
  'clientSession' | 'priceList' | 'otpCode' | '$queryRaw' | '$executeRawUnsafe'
>;

/**
 * Espera máxima por la fila del cliente. Una importación que tiene a los clientes bloqueados no
 * retiene las conexiones del pool: quien no obtiene la fila a tiempo recibe 503. Va por debajo
 * del tope de la transacción (`TOPE_TRANSACCION_MS`), para que venza primero.
 */
const ESPERA_CLIENTE = '3s';
const TOPE_TRANSACCION_MS = 10_000;

/** SQLSTATE de PostgreSQL cuando vence `lock_timeout`. */
const BLOQUEO_VENCIDO = '55P03';

/** El cliente leído con su fila bloqueada (`FOR SHARE`). */
interface ClienteBloqueado {
  email: string;
  activo: boolean;
  priceListId: string;
  requiereOtp: boolean;
}

/** Lo que dejó escrito la transacción de `identificar`. */
type Identificado =
  | { tipo: 'no_registrado' }
  | { tipo: 'acceso'; token: string }
  | { tipo: 'codigo'; sesion: { id: string; token: string }; otpId: string; email: string };

const SIN_CODIGO = () =>
  new ErrorApi(409, 'sin_codigo_pendiente', 'No hay un código pendiente. Identifíquese de nuevo.');

const CODIGO_VENCIDO = () =>
  new ErrorApi(
    400,
    'codigo_vencido',
    'El código venció o se agotaron los intentos. Pida uno nuevo.',
  );

/**
 * Identificación del cliente (tarea 3.6, ADR-010; context/08): documento → lista, registro y
 * código al correo para la lista que lo exige. La lista queda en la sesión, en el servidor.
 *
 * Contra la enumeración y la fuerza bruta (docs/03 §2 y §15): Turnstile, límites por IP,
 * documento y cliente, tiempo mínimo de respuesta (en el controlador), correo enmascarado y
 * códigos de 6 dígitos con HMAC, 10 minutos, 5 intentos y un solo uso, atados a su sesión.
 */
@Injectable()
export class IdentificacionService {
  private readonly registro = new Logger(IdentificacionService.name);

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(HUELLAS) private readonly huellas: Huellas,
    @Inject(TURNSTILE) private readonly turnstile: VerificadorTurnstile,
    @Inject(CORREO) private readonly correo: EnviadorCorreo,
    @Inject(Limitador) private readonly limitador: Limitador,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
    @Inject(SesionClienteService) private readonly sesiones: SesionClienteService,
  ) {}

  async identificar(
    datos: Identificacion,
    turnstile: string,
    contexto: Contexto,
  ): Promise<Resultado<EstadoIdentificacion>> {
    const ip = agruparIp(contexto.ip);
    await this.limitador.consumir([{ regla: REGLAS.identificarIp, valor: ip }]);
    await this.exigirTurnstile(turnstile, contexto.ip, 'identificar');
    // Después de Turnstile: sin resolverlo, nadie gasta los intentos del documento de otro.
    const documento = `${datos.tipoDoc}:${datos.documento}`;
    await this.limitador.consumir([
      { regla: REGLAS.identificarDocumento, valor: `${documento}|${ip}` },
      { regla: REGLAS.identificarDocumentoTotal, valor: documento },
    ]);

    const encontrado = await this.bd.client.findUnique({
      where: { tipoDoc_documento: { tipoDoc: datos.tipoDoc, documento: datos.documento } },
      select: { id: true, activo: true, email: true, priceList: { select: { requiereOtp: true } } },
    });
    if (!encontrado) {
      await this.cerrar(this.bd, contexto.token);
      return { respuesta: { estado: 'NO_REGISTRADO' }, galleta: 'borrar' };
    }
    const pideCodigo = encontrado.activo && encontrado.priceList.requiereOtp;
    // Quien recarga la página con su código vigente lo sigue usando: no gasta otro ni recibe
    // otro correo.
    if (pideCodigo && (await this.tieneCodigoVigente(contexto.token, encontrado.id))) {
      return {
        respuesta: { estado: 'CODIGO_ENVIADO', correo: enmascararCorreo(encontrado.email) },
        galleta: null,
      };
    }
    const limites = pideCodigo ? await this.limitarCodigos(encontrado.id) : [];
    const codigo = nuevoCodigo();
    const ahora = this.reloj();
    const hecho = await this.conCliente(limites, async (tx): Promise<Identificado> => {
      // Primero el bloqueo (el mismo orden que el admin): un cambio de correo, lista o estado
      // a la vez espera, o se ve aquí ya hecho.
      const cliente = await this.bloquearCliente(tx, encontrado.id);
      await this.cerrar(tx, contexto.token);
      if (!cliente) return { tipo: 'no_registrado' };
      const exigeCodigo = cliente.activo && cliente.requiereOtp;
      if (exigeCodigo && pideCodigo) {
        // Hasta verificar el código, la sesión no es del cliente ni tiene su lista.
        const sesion = await this.crearSesion(
          tx,
          { clientId: null, priceListId: await this.listaPorDefecto(tx) },
          contexto,
        );
        const otp = await tx.otpCode.create({
          data: {
            clientId: encontrado.id,
            clientSessionId: sesion.id,
            codeHash: this.huellas.codigo(sesion.id, codigo),
            expiresAt: new Date(ahora + VIGENCIA_CODIGO_MS),
          },
          select: { id: true },
        });
        return { tipo: 'codigo', sesion, otpId: otp.id, email: cliente.email };
      }
      // Lista sin código (la de defecto) o cliente desactivado, que entra como visitante con
      // la lista por defecto (context/12 B32). También quien pasó a una lista con código justo
      // ahora: sus límites de códigos no se contaron, así que entra como visitante.
      const sesion =
        cliente.activo && !exigeCodigo
          ? await this.crearSesion(
              tx,
              { clientId: encontrado.id, priceListId: cliente.priceListId },
              contexto,
            )
          : await this.crearSesion(
              tx,
              { clientId: null, priceListId: await this.listaPorDefecto(tx) },
              contexto,
            );
      return { tipo: 'acceso', token: sesion.token };
    });
    if (hecho.tipo !== 'codigo') await this.limitador.liberar(limites);
    if (hecho.tipo === 'no_registrado') {
      return { respuesta: { estado: 'NO_REGISTRADO' }, galleta: 'borrar' };
    }
    if (hecho.tipo === 'acceso') {
      return { respuesta: { estado: 'ACCESO' }, galleta: this.galleta(hecho.token) };
    }
    await this.enviar(hecho.email, codigo, {
      otpId: hecho.otpId,
      sesionId: hecho.sesion.id,
      limites,
    });
    return {
      respuesta: { estado: 'CODIGO_ENVIADO', correo: enmascararCorreo(hecho.email) },
      galleta: this.galleta(hecho.sesion.token),
    };
  }

  async registrar(
    datos: Registro,
    turnstile: string,
    contexto: Contexto,
  ): Promise<Resultado<EstadoIdentificacion>> {
    await this.limitador.consumir([{ regla: REGLAS.registroIp, valor: agruparIp(contexto.ip) }]);
    await this.exigirTurnstile(turnstile, contexto.ip, 'registro');
    const ahora = new Date(this.reloj());
    try {
      const sesion = await this.bd.$transaction(async (tx) => {
        await this.cerrar(tx, contexto.token);
        const lista = await this.listaPorDefecto(tx);
        const cliente = await tx.client.create({
          data: {
            tipo: datos.tipo,
            tipoDoc: datos.tipoDoc,
            documento: datos.documento,
            dv: datos.dv,
            nombre: datos.nombre,
            email: datos.correo,
            priceListId: lista,
            origen: 'REGISTRO',
            habeasDataAt: ahora,
            habeasDataVersion: VERSION_HABEAS_DATA,
          },
          select: {
            id: true,
            tipo: true,
            tipoDoc: true,
            priceListId: true,
            activo: true,
            origen: true,
          },
        });
        await this.auditoria.registrarCambio(
          {
            actorId: null,
            accion: 'cliente.registrado',
            entidad: 'Client',
            entidadId: cliente.id,
            antes: null,
            despues: cliente,
            // La IP del cliente no queda en una tabla que no se puede borrar (Ley 1581).
            ip: null,
          },
          tx,
        );
        return this.crearSesion(tx, { clientId: cliente.id, priceListId: lista }, contexto);
      });
      return { respuesta: { estado: 'ACCESO' }, galleta: this.galleta(sesion.token) };
    } catch (error) {
      if (codigoPrisma(error) === 'P2002') {
        throw new ErrorApi(
          409,
          'ya_registrado',
          'Ese documento ya está registrado. Identifíquese con él.',
        );
      }
      throw error;
    }
  }

  async verificarCodigo(
    codigo: string,
    contexto: Contexto,
  ): Promise<Resultado<EstadoIdentificacion>> {
    // Sin una sesión a la espera de su código no se anota nada: una ráfaga sin cookie no llena
    // la tabla de límites.
    const sesion = await this.sesionVigente(contexto.token);
    if (!sesion || sesion.clientId !== null) throw SIN_CODIGO();
    const ahora = new Date(this.reloj());
    const otp = await this.bd.otpCode.findFirst({
      where: { clientSessionId: sesion.id, usedAt: null, expiresAt: { gt: ahora } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, clientId: true, codeHash: true },
    });
    if (!otp) throw CODIGO_VENCIDO();
    await this.limitador.consumir([{ regla: REGLAS.verificarIp, valor: agruparIp(contexto.ip) }]);
    // Cada intento cuenta como fallido antes de comparar, bajo el bloqueo del limitador: ni en
    // paralelo se pasa el tope del día. Si acierta, se devuelve.
    const fallo = await this.limitador.consumir([
      { regla: REGLAS.codigoFallido, valor: otp.clientId },
    ]);
    // Reserva el intento antes de comparar: dos solicitudes a la vez no pasan de 5.
    const reservado = await this.bd.otpCode.updateMany({
      where: { id: otp.id, usedAt: null, attempts: { lt: MAX_INTENTOS_CODIGO } },
      data: { attempts: { increment: 1 } },
    });
    if (reservado.count === 0) {
      await this.limitador.liberar(fallo);
      throw CODIGO_VENCIDO();
    }
    if (!this.huellas.codigoCorrecto(sesion.id, codigo, otp.codeHash)) {
      // Evento de seguridad para las alertas (docs/03 §15): el id interno, sin datos personales.
      this.registro.warn(`Código equivocado del cliente ${otp.clientId}`);
      const { attempts } = await this.bd.otpCode.findUniqueOrThrow({
        where: { id: otp.id },
        select: { attempts: true },
      });
      const restantes = Math.max(0, MAX_INTENTOS_CODIGO - attempts);
      if (restantes === 0) throw CODIGO_VENCIDO();
      throw new ErrorApi(
        400,
        'codigo_incorrecto',
        restantes === 1
          ? 'El código no es correcto. Le queda 1 intento.'
          : `El código no es correcto. Le quedan ${restantes} intentos.`,
      );
    }
    await this.limitador.liberar(fallo);
    const nueva = await this.conCliente([], async (tx) => {
      // Con la fila bloqueada: si el admin cambió el correo, la lista o el estado, su cambio ya
      // anuló el código o espera a que esto termine (y entonces cierra la sesión nueva).
      const cliente = await this.bloquearCliente(tx, otp.clientId);
      if (!cliente?.activo) return null;
      const usado = await tx.otpCode.updateMany({
        where: { id: otp.id, usedAt: null },
        data: { usedAt: ahora },
      });
      if (usado.count === 0) return null;
      // Rota: la sesión pendiente se cierra y la verificada lleva otro token.
      const cerrada = await tx.clientSession.updateMany({
        where: { id: sesion.id, revokedAt: null },
        data: { revokedAt: ahora },
      });
      if (cerrada.count === 0) return null;
      return this.crearSesion(
        tx,
        { clientId: otp.clientId, priceListId: cliente.priceListId, otpVerificadoAt: ahora },
        contexto,
      );
    });
    if (!nueva) throw CODIGO_VENCIDO();
    return { respuesta: { estado: 'ACCESO' }, galleta: this.galleta(nueva.token) };
  }

  async reenviarCodigo(contexto: Contexto): Promise<Resultado<EstadoIdentificacion>> {
    const sesion = await this.sesionVigente(contexto.token);
    if (!sesion || sesion.clientId !== null) throw SIN_CODIGO();
    const ultimo = await this.bd.otpCode.findFirst({
      where: { clientSessionId: sesion.id },
      orderBy: { createdAt: 'desc' },
      select: { clientId: true },
    });
    if (!ultimo) throw SIN_CODIGO();
    const limites = await this.limitarCodigos(ultimo.clientId);
    const codigo = nuevoCodigo();
    const ahora = this.reloj();
    const creado = await this.conCliente(limites, async (tx) => {
      const cliente = await this.bloquearCliente(tx, ultimo.clientId);
      if (!cliente?.activo || !cliente.requiereOtp) return null;
      // Un cambio del admin anterior a este bloqueo ya cerró la sesión.
      const viva = await tx.clientSession.count({ where: { id: sesion.id, revokedAt: null } });
      if (viva === 0) return null;
      const otp = await tx.otpCode.create({
        data: {
          clientId: ultimo.clientId,
          clientSessionId: sesion.id,
          codeHash: this.huellas.codigo(sesion.id, codigo),
          // Inactivo hasta enviarse: mientras sale el correo, el cliente sigue usando el anterior.
          expiresAt: new Date(ahora),
        },
        select: { id: true },
      });
      return { otpId: otp.id, email: cliente.email };
    });
    if (!creado) {
      await this.limitador.liberar(limites);
      throw SIN_CODIGO();
    }
    await this.enviar(creado.email, codigo, { otpId: creado.otpId, sesionId: null, limites });
    // Enviado el nuevo, se activa y se anulan los anteriores de la sesión (si el correo falla,
    // el cliente conserva el que ya tenía).
    // Si esto falla, el correo ya salió con un código que no se activa; el anterior sigue
    // sirviendo, así que se responde igual y se deja el aviso.
    const enviado = this.reloj();
    await this.bd
      .$transaction(async (tx) => {
        await tx.otpCode.updateMany({
          where: { clientSessionId: sesion.id, usedAt: null, id: { not: creado.otpId } },
          data: { usedAt: new Date(enviado) },
        });
        await tx.otpCode.updateMany({
          where: { id: creado.otpId, usedAt: null },
          data: { expiresAt: new Date(enviado + VIGENCIA_CODIGO_MS) },
        });
      })
      .catch((error: unknown) => {
        this.registro.warn(
          `No se activó el código reenviado ${creado.otpId}: ${(error as Error).name}`,
        );
      });
    return {
      respuesta: { estado: 'CODIGO_ENVIADO', correo: enmascararCorreo(creado.email) },
      galleta: null,
    };
  }

  async salir(contexto: Contexto): Promise<Resultado<{ ok: true }>> {
    await this.cerrar(this.bd, contexto.token);
    return { respuesta: { ok: true }, galleta: 'borrar' };
  }

  /**
   * Lo que la web muestra al cargar. Lleva el nombre del cliente registrado, con código o sin él,
   * para que Offi lo salude: lo decidió el usuario (context/12 B55) aceptando que quien escriba un
   * documento ajeno vea ese nombre. No lleva el correo, el documento ni la lista. El visitante sin
   * registro no tiene nombre.
   */
  async estado(token: string | null): Promise<SesionCliente> {
    const sesion = await this.sesiones.sesionValidada(token);
    if (!sesion) return { estado: 'SIN_SESION' };
    // Derivada del id (no del token) y corta: no sirve para entrar ni para ubicar la sesión.
    const huella = sha256(
      `huella-sesion:${sesion.id}:${sesion.priceListId}:${sesion.clienteVerificadoId ?? ''}`,
    ).slice(0, 16);
    // El cliente de la sesión, con código o sin él: al visitante sin registro no le toca etiqueta.
    const fila = await this.bd.clientSession.findUnique({
      where: { id: sesion.id },
      select: { clientId: true, client: { select: { nombre: true } } },
    });
    const etiqueta = fila?.clientId ? this.huellas.etiquetaCliente(fila.clientId) : null;
    if (sesion.clienteVerificadoId === null) {
      // Solo la sesión de un visitante tiene códigos: la que espera el de la lista 2.
      const pendiente = await this.bd.otpCode.count({ where: { clientSessionId: sesion.id } });
      return pendiente > 0
        ? { estado: 'CODIGO_PENDIENTE' }
        : { estado: 'ACCESO', nombre: fila?.client?.nombre ?? null, huella, etiqueta };
    }
    return { estado: 'ACCESO', nombre: fila?.client?.nombre ?? null, huella, etiqueta };
  }

  /** La sesión del token, si está viva (ni cerrada ni vencida). */
  private async sesionVigente(token: string | null): Promise<SesionVigente | null> {
    if (!token) return null;
    return this.bd.clientSession.findFirst({
      where: {
        tokenHash: sha256(token),
        revokedAt: null,
        expiresAt: { gt: new Date(this.reloj()) },
      },
      select: { id: true, clientId: true, priceListId: true, otpVerificadoAt: true },
    });
  }

  /** ¿La sesión del token espera un código vigente de este cliente? */
  private async tieneCodigoVigente(token: string | null, clientId: string): Promise<boolean> {
    const sesion = await this.sesionVigente(token);
    if (!sesion || sesion.clientId !== null) return false;
    const vigentes = await this.bd.otpCode.count({
      where: {
        clientSessionId: sesion.id,
        clientId,
        usedAt: null,
        expiresAt: { gt: new Date(this.reloj()) },
        attempts: { lt: MAX_INTENTOS_CODIGO },
      },
    });
    return vigentes > 0;
  }

  /**
   * Códigos limitados por cliente: 1 por minuto y 5 por hora (docs/03 §2), y ninguno si ya
   * llegó al tope de códigos equivocados del día.
   */
  private limitarCodigos(clientId: string): Promise<string[]> {
    return this.limitador.consumir([
      { regla: REGLAS.codigoMinuto, valor: clientId },
      { regla: REGLAS.codigoHora, valor: clientId },
      { regla: REGLAS.codigoFallido, valor: clientId, soloRevisar: true },
    ]);
  }

  /**
   * Transacción que bloquea la fila de un cliente, con espera limitada (503 si vence). Si falla,
   * devuelve los intentos `limites` que ya se habían anotado.
   */
  private async conCliente<T>(
    limites: readonly string[],
    trabajo: (tx: Transaccion) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.bd.$transaction(
        async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${ESPERA_CLIENTE}'`);
          return trabajo(tx);
        },
        { timeout: TOPE_TRANSACCION_MS },
      );
    } catch (error) {
      await this.limitador.liberar(limites).catch(() => undefined);
      // 55P03: venció la espera de la fila. P2028: venció la transacción o no hubo conexión.
      if (sqlstateCrudo(error) !== BLOQUEO_VENCIDO && codigoPrisma(error) !== 'P2028') throw error;
      this.registro.warn('Identificación: espera de la fila del cliente vencida');
      throw new ErrorApi(
        503,
        'servicio_ocupado',
        'Estamos actualizando datos. Intente en unos segundos.',
      );
    }
  }

  /** El cliente con su fila bloqueada hasta el fin de la transacción, o `null` si no existe. */
  private async bloquearCliente(tx: Transaccion, id: string): Promise<ClienteBloqueado | null> {
    const filas = await tx.$queryRaw<ClienteBloqueado[]>`
      SELECT c.email, c.activo, c."priceListId", p."requiereOtp"
      FROM "Client" c JOIN "PriceList" p ON p.id = c."priceListId"
      WHERE c.id = ${id}::uuid
      FOR SHARE OF c`;
    return filas[0] ?? null;
  }

  /**
   * Envía el código. Si el correo falla, anula el código (y la sesión pendiente recién creada,
   * si la hay), devuelve los intentos que gastó y responde 503: no queda un código que nadie
   * recibió, y el reintento no espera el minuto entre códigos.
   */
  private async enviar(
    correo: string,
    codigo: string,
    creado: { otpId: string; sesionId: string | null; limites: readonly string[] },
  ): Promise<void> {
    try {
      await this.correo.enviarCodigo(correo, codigo);
    } catch (error) {
      // Solo el tipo de falla: ni el correo ni el código.
      this.registro.error(`No se pudo enviar el código: ${(error as Error).name}`);
      const ahora = new Date(this.reloj());
      await this.bd.otpCode.updateMany({ where: { id: creado.otpId }, data: { usedAt: ahora } });
      if (creado.sesionId) {
        await this.bd.clientSession.updateMany({
          where: { id: creado.sesionId, revokedAt: null },
          data: { revokedAt: ahora },
        });
      }
      await this.limitador.liberar(creado.limites);
      throw new ErrorApi(
        503,
        'correo_no_disponible',
        'No pudimos enviar el código. Intente en unos minutos.',
      );
    }
  }

  private async exigirTurnstile(token: string, ip: string, accion: AccionTurnstile) {
    if (!(await this.turnstile.verificar(token, ip, accion))) {
      throw new ErrorApi(
        403,
        'turnstile_invalido',
        'No pudimos comprobar que no es un robot. Recargue la página e intente de nuevo.',
      );
    }
  }

  private async crearSesion(
    tx: Consultas,
    datos: { clientId: string | null; priceListId: string; otpVerificadoAt?: Date },
    contexto: Contexto,
  ): Promise<{ id: string; token: string }> {
    const token = nuevoToken();
    const sesion = await tx.clientSession.create({
      data: {
        clientId: datos.clientId,
        priceListId: datos.priceListId,
        otpVerificadoAt: datos.otpVerificadoAt ?? null,
        tokenHash: sha256(token),
        expiresAt: new Date(this.reloj() + VIGENCIA_SESION_MS),
        ipHash: this.huellas.ip(agruparIp(contexto.ip)),
      },
      select: { id: true },
    });
    return { id: sesion.id, token };
  }

  /** Cierra la sesión del token, si hay una (rotación: cada identificación da un token nuevo). */
  private async cerrar(tx: Consultas, token: string | null): Promise<void> {
    if (!token) return;
    await tx.clientSession.updateMany({
      where: { tokenHash: sha256(token), revokedAt: null },
      data: { revokedAt: new Date(this.reloj()) },
    });
  }

  private async listaPorDefecto(tx: Consultas): Promise<string> {
    const lista = await tx.priceList.findFirst({
      where: { esDefault: true },
      select: { id: true },
    });
    if (!lista) throw new Error('No hay lista de precios por defecto');
    return lista.id;
  }

  private galleta(token: string): Galleta {
    return { token, segundos: Math.floor(VIGENCIA_SESION_MS / 1000) };
  }
}
