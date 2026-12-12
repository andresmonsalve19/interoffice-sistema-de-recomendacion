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
import { codigoPrisma } from '../comun/bd.js';
import { ErrorApi } from '../comun/error-api.js';
import { PRISMA, RELOJ, type Reloj } from '../configuracion.js';
import type { EnviadorCorreo } from './correo.js';
import { type Huellas, nuevoCodigo } from './huellas.js';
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

/** Una sesión viva del cliente, para la API del cliente (3.7 en adelante). */
export interface SesionVigente {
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
  ) {}

  async identificar(
    datos: Identificacion,
    turnstile: string,
    contexto: Contexto,
  ): Promise<Resultado<EstadoIdentificacion>> {
    await this.limitador.consumir([{ regla: REGLAS.identificarIp, valor: contexto.ip }]);
    await this.exigirTurnstile(turnstile, contexto.ip, 'identificar');
    // Después de Turnstile: sin resolverlo, nadie gasta los intentos del documento de otro.
    await this.limitador.consumir([
      { regla: REGLAS.identificarDocumento, valor: `${datos.tipoDoc}:${datos.documento}` },
    ]);

    const cliente = await this.bd.client.findUnique({
      where: { tipoDoc_documento: { tipoDoc: datos.tipoDoc, documento: datos.documento } },
      select: {
        id: true,
        activo: true,
        email: true,
        priceListId: true,
        priceList: { select: { requiereOtp: true } },
      },
    });
    if (!cliente) {
      await this.cerrar(this.bd, contexto.token);
      return { respuesta: { estado: 'NO_REGISTRADO' }, galleta: 'borrar' };
    }
    if (cliente.activo && cliente.priceList.requiereOtp) {
      return this.enviarPrimerCodigo(cliente, contexto);
    }
    // Lista sin código (la de defecto) o cliente desactivado, que entra como visitante con la
    // lista por defecto (context/12 B32).
    const sesion = await this.bd.$transaction(async (tx) => {
      await this.cerrar(tx, contexto.token);
      return cliente.activo
        ? this.crearSesion(tx, { clientId: cliente.id, priceListId: cliente.priceListId }, contexto)
        : this.crearSesion(
            tx,
            { clientId: null, priceListId: await this.listaPorDefecto(tx) },
            contexto,
          );
    });
    return { respuesta: { estado: 'ACCESO' }, galleta: this.galleta(sesion.token) };
  }

  async registrar(
    datos: Registro,
    turnstile: string,
    contexto: Contexto,
  ): Promise<Resultado<EstadoIdentificacion>> {
    await this.limitador.consumir([{ regla: REGLAS.registroIp, valor: contexto.ip }]);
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
    await this.limitador.consumir([{ regla: REGLAS.verificarIp, valor: contexto.ip }]);
    const sesion = await this.sesionVigente(contexto.token);
    if (!sesion || sesion.clientId !== null) throw SIN_CODIGO();
    const ahora = new Date(this.reloj());
    const otp = await this.bd.otpCode.findFirst({
      where: { clientSessionId: sesion.id, usedAt: null, expiresAt: { gt: ahora } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, clientId: true, codeHash: true },
    });
    if (!otp) throw CODIGO_VENCIDO();
    // Reserva el intento antes de comparar: dos solicitudes a la vez no pasan de 5.
    const reservado = await this.bd.otpCode.updateMany({
      where: { id: otp.id, usedAt: null, attempts: { lt: MAX_INTENTOS_CODIGO } },
      data: { attempts: { increment: 1 } },
    });
    if (reservado.count === 0) throw CODIGO_VENCIDO();
    if (!this.huellas.codigoCorrecto(sesion.id, codigo, otp.codeHash)) {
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
    const nueva = await this.bd.$transaction(async (tx) => {
      const usado = await tx.otpCode.updateMany({
        where: { id: otp.id, usedAt: null },
        data: { usedAt: ahora },
      });
      if (usado.count === 0) return null;
      const cliente = await tx.client.findUnique({
        where: { id: otp.clientId },
        select: { activo: true, priceListId: true },
      });
      if (!cliente?.activo) return null;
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
      select: {
        clientId: true,
        client: {
          select: { email: true, activo: true, priceList: { select: { requiereOtp: true } } },
        },
      },
    });
    if (!ultimo?.client.activo || !ultimo.client.priceList.requiereOtp) throw SIN_CODIGO();
    await this.limitarCodigos(ultimo.clientId);
    const codigo = nuevoCodigo();
    const ahora = this.reloj();
    const otpId = await this.bd.$transaction(async (tx) => {
      // Un código nuevo anula los anteriores de la sesión.
      await tx.otpCode.updateMany({
        where: { clientSessionId: sesion.id, usedAt: null },
        data: { usedAt: new Date(ahora) },
      });
      const otp = await tx.otpCode.create({
        data: {
          clientId: ultimo.clientId,
          clientSessionId: sesion.id,
          codeHash: this.huellas.codigo(sesion.id, codigo),
          expiresAt: new Date(ahora + VIGENCIA_CODIGO_MS),
        },
        select: { id: true },
      });
      return otp.id;
    });
    await this.enviar(ultimo.client.email, codigo, { otpId, sesionId: null });
    return {
      respuesta: { estado: 'CODIGO_ENVIADO', correo: enmascararCorreo(ultimo.client.email) },
      galleta: null,
    };
  }

  async salir(contexto: Contexto): Promise<Resultado<{ ok: true }>> {
    await this.cerrar(this.bd, contexto.token);
    return { respuesta: { ok: true }, galleta: 'borrar' };
  }

  /** Lo que la web muestra al cargar. El nombre es del propio cliente. */
  async estado(token: string | null): Promise<SesionCliente> {
    const sesion = await this.sesionVigente(token);
    if (!sesion) return { estado: 'SIN_SESION' };
    if (sesion.clientId === null) {
      const pendiente = await this.bd.otpCode.count({ where: { clientSessionId: sesion.id } });
      if (pendiente > 0) return { estado: 'CODIGO_PENDIENTE' };
      return { estado: 'ACCESO', nombre: null };
    }
    const cliente = await this.bd.client.findUnique({
      where: { id: sesion.clientId },
      select: { nombre: true },
    });
    return { estado: 'ACCESO', nombre: cliente?.nombre ?? null };
  }

  /** La sesión del token, si está viva (ni cerrada ni vencida). */
  async sesionVigente(token: string | null): Promise<SesionVigente | null> {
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

  /** Cliente de la lista 2 que se identifica: sesión pendiente (lista por defecto) y código. */
  private async enviarPrimerCodigo(
    cliente: { id: string; email: string },
    contexto: Contexto,
  ): Promise<Resultado<EstadoIdentificacion>> {
    await this.limitarCodigos(cliente.id);
    const codigo = nuevoCodigo();
    const ahora = this.reloj();
    const { sesion, otpId } = await this.bd.$transaction(async (tx) => {
      await this.cerrar(tx, contexto.token);
      // Hasta verificar el código, la sesión no es del cliente ni tiene su lista.
      const sesion = await this.crearSesion(
        tx,
        { clientId: null, priceListId: await this.listaPorDefecto(tx) },
        contexto,
      );
      const otp = await tx.otpCode.create({
        data: {
          clientId: cliente.id,
          clientSessionId: sesion.id,
          codeHash: this.huellas.codigo(sesion.id, codigo),
          expiresAt: new Date(ahora + VIGENCIA_CODIGO_MS),
        },
        select: { id: true },
      });
      return { sesion, otpId: otp.id };
    });
    await this.enviar(cliente.email, codigo, { otpId, sesionId: sesion.id });
    return {
      respuesta: { estado: 'CODIGO_ENVIADO', correo: enmascararCorreo(cliente.email) },
      galleta: this.galleta(sesion.token),
    };
  }

  /** Reenvío limitado por cliente: 1 por minuto y 5 por hora (docs/03 §2). */
  private limitarCodigos(clientId: string) {
    return this.limitador.consumir([
      { regla: REGLAS.codigoMinuto, valor: clientId },
      { regla: REGLAS.codigoHora, valor: clientId },
    ]);
  }

  /**
   * Envía el código. Si el correo falla, anula el código (y la sesión pendiente recién creada,
   * si la hay) y responde 503: no queda un código que nadie recibió.
   */
  private async enviar(
    correo: string,
    codigo: string,
    creado: { otpId: string; sesionId: string | null },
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
        ipHash: this.huellas.ip(contexto.ip),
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
