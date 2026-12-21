import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ClientePrisma, TipoCliente, TipoDocumento } from '@interoffice/db';
import {
  autorizacionAceptada,
  enmascararCorreo,
  enmascararDocumento,
  type EstadoIdentificacion,
  MIN_CONTRASENA_CLIENTE,
  RUTA_RESTABLECER,
  type SesionCliente,
  VIGENCIA_ENLACE_RECUPERACION_MIN,
} from '@interoffice/shared';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { desvincularSeguimiento } from '../datos-tablero/seguimiento.js';
import { nuevoToken, sha256 } from '../auth-admin/codigos.js';
import {
  normalizarParaComparar,
  palabrasDelContexto,
  quedaCortaSinContexto,
  VERIFICADOR_FILTRADAS,
  type VerificadorFiltradas,
} from '../auth-admin/contrasena-segura.js';
import { hashContrasena, verificarContrasena } from '../auth-admin/contrasenas.js';
import { codigoPrisma, sqlstateCrudo } from '../comun/bd.js';
import { ErrorApi } from '../comun/error-api.js';
import { SesionClienteService } from '../sesion-cliente/sesion-cliente.service.js';
import { ENTORNO, PRISMA, RELOJ, type Reloj } from '../configuracion.js';
import type { Entorno } from '../entorno.js';
import type { EnviadorCorreo } from './correo.js';
import type { Huellas } from './huellas.js';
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

export interface Identificacion {
  tipoDoc: TipoDocumento;
  documento: string;
}

export interface Registro extends Identificacion {
  tipo: TipoCliente;
  dv: number | null;
  nombre: string;
  correo: string;
  contrasena: string;
  /** Aceptó la casilla aparte del seguimiento comercial. */
  versiones: { autorizacion: string; seguimiento: string | null };
}

type Consultas = Pick<ClientePrisma, 'clientSession' | 'priceList'>;
type Transaccion = Pick<
  ClientePrisma,
  | 'client'
  | 'clientSession'
  | 'clientPasswordReset'
  | 'priceList'
  | 'auditLog'
  | 'rateLimitHit'
  | '$queryRaw'
  | '$executeRawUnsafe'
>;

/** Lo que responde pedir el enlace, exista o no el documento (ADR-038). */
export interface EnlaceSolicitado {
  estado: 'ENVIADO';
}

/** Lo que responde revisar un enlace que todavía sirve. */
export interface EnlaceVigente {
  estado: 'VIGENTE';
  /** El documento de la cuenta, enmascarado («***456»). */
  tipoDoc: string;
  documento: string;
}

/**
 * Espera máxima por la fila del cliente. Una importación que tiene a los clientes bloqueados no
 * retiene las conexiones del pool: quien no obtiene la fila a tiempo recibe 503. Va por debajo
 * del tope de la transacción (`TOPE_TRANSACCION_MS`), para que venza primero.
 */
const ESPERA_CLIENTE = '3s';
const TOPE_TRANSACCION_MS = 10_000;

/** SQLSTATE de PostgreSQL cuando vence `lock_timeout`. */
const BLOQUEO_VENCIDO = '55P03';

/** El cliente leído con su fila bloqueada. */
interface ClienteBloqueado {
  email: string;
  activo: boolean;
  priceListId: string;
  contrasenaHash: string | null;
}

/** Documento o contraseña equivocados: el mismo mensaje, para no decir cuál de los dos. */
const CONTRASENA_INCORRECTA = () =>
  new ErrorApi(401, 'contrasena_incorrecta', 'El documento o la contraseña no son correctos.');

const CUENTA_INACTIVA = () =>
  new ErrorApi(403, 'cuenta_inactiva', 'Su cuenta no está activa. Comuníquese con Interoffice.');

const NO_REGISTRADO = () =>
  new ErrorApi(404, 'no_registrado', 'Ese documento no está registrado. Regístrese para entrar.');

const SIN_CONTRASENA = () =>
  new ErrorApi(409, 'sin_contrasena', 'Este cliente aún no tiene contraseña. Créela para entrar.');

/** El enlace no existe, ya se usó, se pidió otro o venció: para quien lo abre es lo mismo. */
const ENLACE_VENCIDO = () =>
  new ErrorApi(
    410,
    'enlace_vencido',
    'Este enlace ya no sirve: se usó, se pidió otro o pasó su tiempo. Pida uno nuevo.',
  );

const YA_TIENE_CONTRASENA = () =>
  new ErrorApi(
    409,
    'ya_tiene_contrasena',
    'Este cliente ya tiene contraseña. Escríbala para entrar.',
  );

/**
 * Identificación del cliente (tarea 3.6, ADR-010; contraseña desde la 0.12, ADR-036): documento
 * y contraseña, para la lista 1 y la 2. La primera vez, el cliente que ya está en la base la crea
 * ahí mismo y le llega un aviso al correo registrado; quien se registra la pone en el registro.
 * La lista queda en la sesión, en el servidor. No hay visitantes: toda sesión es de un cliente.
 *
 * Contra la enumeración y la fuerza bruta (docs/03 §2, §15 y §42): Turnstile, límites por IP,
 * documento y cliente, tiempo mínimo de respuesta (en el controlador), correo enmascarado,
 * argon2id y tope de contraseñas equivocadas por cliente.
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
    @Inject(VERIFICADOR_FILTRADAS) private readonly filtradas: VerificadorFiltradas,
    @Inject(ENTORNO) private readonly entorno: Entorno,
  ) {}

  /**
   * Primer paso: ¿el documento está registrado y tiene contraseña? No abre sesión; cierra la que
   * traiga la cookie, porque quien vuelve a identificarse va a entrar como otro o de nuevo.
   */
  async identificar(
    datos: Identificacion,
    turnstile: string,
    contexto: Contexto,
  ): Promise<Resultado<EstadoIdentificacion>> {
    await this.limitarDocumento(datos, turnstile, contexto, REGLAS.identificarIp, 'identificar');
    const encontrado = await this.bd.client.findUnique({
      where: { tipoDoc_documento: { tipoDoc: datos.tipoDoc, documento: datos.documento } },
      select: { email: true, contrasenaAt: true },
    });
    await this.cerrar(this.bd, contexto.token);
    if (!encontrado) return { respuesta: { estado: 'NO_REGISTRADO' }, galleta: 'borrar' };
    return {
      respuesta: encontrado.contrasenaAt
        ? { estado: 'CONTRASENA' }
        : { estado: 'CREAR_CONTRASENA', correo: enmascararCorreo(encontrado.email) },
      galleta: 'borrar',
    };
  }

  /** Entrar con el documento y la contraseña. */
  async ingresar(
    datos: Identificacion,
    contrasena: string,
    turnstile: string,
    contexto: Contexto,
  ): Promise<Resultado<EstadoIdentificacion>> {
    const ip = agruparIp(contexto.ip);
    await this.limitador.consumir([{ regla: REGLAS.contrasenaIp, valor: ip }]);
    await this.exigirTurnstile(turnstile, contexto.ip, 'contrasena');
    const cliente = await this.bd.client.findUnique({
      where: { tipoDoc_documento: { tipoDoc: datos.tipoDoc, documento: datos.documento } },
      select: { id: true, activo: true, contrasenaHash: true },
    });
    if (!cliente?.contrasenaHash) {
      // Sin cliente o sin contraseña, el intento gasta los del documento, como `identificar`:
      // entrar no sirve para recorrer documentos más rápido que identificarse.
      await this.consumirDocumento(datos, ip);
      if (!cliente) throw CONTRASENA_INCORRECTA();
      throw SIN_CONTRASENA();
    }
    // Cada intento cuenta como fallido antes de comparar, bajo el bloqueo del limitador: ni en
    // paralelo se pasa el tope. Si acierta, se devuelve ese intento; los fallidos de antes se
    // quedan (entrar bien no borra los intentos de otro).
    const intento = await this.limitador.consumir([
      { regla: REGLAS.contrasenaFallida, valor: `${cliente.id}|${ip}` },
      { regla: REGLAS.contrasenaFallidaTotal, valor: cliente.id },
    ]);
    let acierta: boolean;
    try {
      acierta = await verificarContrasena(cliente.contrasenaHash, contrasena);
    } catch (error) {
      // Sin comparar (argon2 ocupado o caído): no es una contraseña equivocada.
      await this.limitador.liberar(intento).catch(() => undefined);
      throw error;
    }
    if (!acierta) {
      // Evento de seguridad para las alertas (docs/03 §15): el id interno, sin datos personales.
      this.registro.warn(`Contraseña equivocada del cliente ${cliente.id}`);
      throw CONTRASENA_INCORRECTA();
    }
    await this.limitador.liberar(intento);
    // Después de la contraseña: quien no la sabe no se entera de si la cuenta está activa.
    if (!cliente.activo) throw CUENTA_INACTIVA();
    const hash = cliente.contrasenaHash;
    const sesion = await this.conCliente([], async (tx) => {
      // Con la fila bloqueada: si el admin borró la contraseña o desactivó al cliente mientras
      // tanto, su cambio se ve aquí; si llega después, cierra la sesión nueva.
      const fila = await this.bloquearCliente(tx, cliente.id);
      if (!fila || fila.contrasenaHash !== hash) throw CONTRASENA_INCORRECTA();
      if (!fila.activo) throw CUENTA_INACTIVA();
      await this.cerrar(tx, contexto.token);
      return this.crearSesion(tx, cliente.id, fila.priceListId, contexto);
    });
    return { respuesta: { estado: 'ACCESO' }, galleta: this.galleta(sesion.token) };
  }

  /**
   * La primera vez de un cliente que ya está en la base (lo cargó el admin o se registró antes de
   * la 0.12): crea su contraseña y entra. Le llega un aviso al correo registrado; si no fue él,
   * llama y el admin la borra (context/12 B88).
   */
  async crearContrasena(
    datos: Identificacion,
    contrasena: string,
    turnstile: string,
    contexto: Contexto,
  ): Promise<Resultado<EstadoIdentificacion>> {
    const delDocumento = await this.limitarDocumento(
      datos,
      turnstile,
      contexto,
      REGLAS.contrasenaIp,
      'contrasena',
    );
    const cliente = await this.bd.client.findUnique({
      where: { tipoDoc_documento: { tipoDoc: datos.tipoDoc, documento: datos.documento } },
      select: { id: true, activo: true, email: true, nombre: true, contrasenaAt: true },
    });
    if (!cliente) throw NO_REGISTRADO();
    if (cliente.contrasenaAt) throw YA_TIENE_CONTRASENA();
    if (!cliente.activo) throw CUENTA_INACTIVA();
    await this.revisarContrasenaNueva(
      contrasena,
      { correo: cliente.email, nombre: cliente.nombre, documento: datos.documento },
      // Una contraseña rechazada no gasta los intentos del documento: el cliente prueba otra.
      delDocumento,
    );
    // Fuera de la transacción: argon2 tarda y no debe retener la fila.
    const hash = await hashContrasena(contrasena);
    const hecho = await this.conCliente([], async (tx) => {
      const fila = await this.bloquearCliente(tx, cliente.id, 'actualizar');
      if (!fila) throw NO_REGISTRADO();
      // Dos creaciones a la vez: gana la primera; la segunda ve el hash y no lo pisa.
      if (fila.contrasenaHash) throw YA_TIENE_CONTRASENA();
      if (!fila.activo) throw CUENTA_INACTIVA();
      await tx.client.update({
        where: { id: cliente.id },
        data: { contrasenaHash: hash, contrasenaAt: new Date(this.reloj()) },
        select: { id: true },
      });
      await this.auditoria.registrarCambio(
        {
          actorId: null,
          accion: 'cliente.contrasena_creada',
          entidad: 'Client',
          entidadId: cliente.id,
          antes: { tieneContrasena: false },
          despues: { tieneContrasena: true },
          // La IP del cliente no queda en una tabla que no se puede borrar (Ley 1581).
          ip: null,
        },
        tx,
      );
      await this.cerrar(tx, contexto.token);
      const sesion = await this.crearSesion(tx, cliente.id, fila.priceListId, contexto);
      return { token: sesion.token, email: fila.email };
    });
    // Sin esperar: la sesión ya está creada y un correo caído no debe dejar al cliente afuera.
    // Solo el tipo de falla: ni el correo ni el documento.
    void this.correo.enviarAvisoContrasena(hecho.email).catch((error: unknown) => {
      this.registro.error(
        `No se pudo enviar el aviso de contraseña del cliente ${cliente.id}: ${(error as Error).name}`,
      );
    });
    return { respuesta: { estado: 'ACCESO' }, galleta: this.galleta(hecho.token) };
  }

  async registrar(
    datos: Registro,
    turnstile: string,
    contexto: Contexto,
  ): Promise<Resultado<EstadoIdentificacion>> {
    const registroIp = await this.limitador.consumir([
      { regla: REGLAS.registroIp, valor: agruparIp(contexto.ip) },
    ]);
    await this.exigirTurnstile(turnstile, contexto.ip, 'registro');
    // Una contraseña rechazada no gasta el registro de la conexión: en una oficina, varios
    // intentos con contraseñas débiles no dejarían a los demás sin registrarse.
    await this.revisarContrasenaNueva(
      datos.contrasena,
      { correo: datos.correo, nombre: datos.nombre, documento: datos.documento },
      registroIp,
    );
    const hash = await hashContrasena(datos.contrasena);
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
            habeasDataVersion: datos.versiones.autorizacion,
            ...(datos.versiones.seguimiento !== null
              ? { seguimientoAt: ahora, seguimientoVersion: datos.versiones.seguimiento }
              : {}),
            contrasenaHash: hash,
            contrasenaAt: ahora,
          },
          select: {
            id: true,
            tipo: true,
            tipoDoc: true,
            priceListId: true,
            activo: true,
            origen: true,
            habeasDataVersion: true,
            seguimientoVersion: true,
          },
        });
        await this.auditoria.registrarCambio(
          {
            actorId: null,
            accion: 'cliente.registrado',
            entidad: 'Client',
            entidadId: cliente.id,
            antes: null,
            despues: { ...cliente, tieneContrasena: true },
            // La IP del cliente no queda en una tabla que no se puede borrar (Ley 1581).
            ip: null,
          },
          tx,
        );
        return this.crearSesion(tx, cliente.id, lista, contexto);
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

  /**
   * Pide el enlace para cambiar la contraseña olvidada (ADR-038). Responde lo mismo esté o no
   * registrado el documento, y el correo sale sin esperarlo: ni la respuesta ni su demora dicen si
   * existe (el controlador iguala el tiempo). Solo un cliente activo recibe el enlace, en su
   * correo registrado. Pedir otro borra los anteriores.
   */
  async solicitarRecuperacion(
    datos: Identificacion,
    turnstile: string,
    contexto: Contexto,
  ): Promise<Resultado<EnlaceSolicitado>> {
    const ip = agruparIp(contexto.ip);
    await this.limitador.consumir([{ regla: REGLAS.recuperarIp, valor: ip }]);
    await this.exigirTurnstile(turnstile, contexto.ip, 'recuperar');
    // Por documento, exista o no: el 429 tampoco dice si está registrado.
    const documento = `${datos.tipoDoc}:${datos.documento}`;
    await this.limitador.consumir([
      { regla: REGLAS.recuperarDocumento, valor: documento },
      { regla: REGLAS.recuperarDocumentoDia, valor: documento },
    ]);
    const enviado: Resultado<EnlaceSolicitado> = {
      respuesta: { estado: 'ENVIADO' },
      galleta: null,
    };
    const cliente = await this.bd.client.findUnique({
      where: { tipoDoc_documento: { tipoDoc: datos.tipoDoc, documento: datos.documento } },
      select: { id: true, activo: true },
    });
    if (!cliente?.activo) return enviado;
    const token = nuevoToken();
    const ahora = this.reloj();
    // De paso, los vencidos de todos los clientes, que no le sirven a nadie. Aparte de la
    // transacción, que no toma filas de otros; si choca con otra limpieza, queda para la próxima.
    await this.bd.clientPasswordReset
      .deleteMany({ where: { expiresAt: { lt: new Date(ahora) } } })
      .catch(() => undefined);
    const destino = await this.conCliente([], async (tx) => {
      // Con la fila bloqueada: si el admin cambia el correo a la vez, o el enlace se crea antes y
      // su cambio lo borra, o se crea después y va al correo nuevo.
      const fila = await this.bloquearCliente(tx, cliente.id, 'actualizar');
      if (!fila?.activo) return null;
      // Uno pendiente a la vez: el que se pide reemplaza a los anteriores.
      await tx.clientPasswordReset.deleteMany({ where: { clientId: cliente.id } });
      await tx.clientPasswordReset.create({
        data: {
          clientId: cliente.id,
          tokenHash: sha256(token),
          createdAt: new Date(ahora),
          expiresAt: new Date(ahora + VIGENCIA_ENLACE_RECUPERACION_MIN * 60_000),
        },
        select: { id: true },
      });
      return fila.email;
    }).catch((error: unknown) => {
      // Una importación tiene la fila bloqueada: el 503 diría que el documento existe. Se
      // responde igual y el cliente pide otro enlace si no le llega.
      if (error instanceof ErrorApi && error.codigo === 'servicio_ocupado') {
        this.registro.warn(`Recuperación: fila del cliente ${cliente.id} ocupada; no se envió`);
        return null;
      }
      throw error;
    });
    if (destino === null) return enviado;
    // El token va después de `#`: el navegador no lo manda al abrir la página (ni a Caddy ni en
    // el `Referer`).
    const enlace = `${this.entorno.WEB_ORIGEN}${RUTA_RESTABLECER}#${token}`;
    void this.correo.enviarEnlaceRecuperacion(destino, enlace).catch((error: unknown) => {
      this.registro.error(
        `No se pudo enviar el enlace de recuperación del cliente ${cliente.id}: ${(error as Error).name}`,
      );
    });
    return enviado;
  }

  /** ¿El enlace todavía sirve? Para que la web no pida la contraseña nueva en vano. */
  async revisarEnlace(token: string, contexto: Contexto): Promise<EnlaceVigente> {
    await this.limitador.consumir([{ regla: REGLAS.restablecerIp, valor: agruparIp(contexto.ip) }]);
    const enlace = await this.bd.clientPasswordReset.findUnique({
      where: { tokenHash: sha256(token) },
      select: {
        expiresAt: true,
        client: { select: { activo: true, tipoDoc: true, documento: true } },
      },
    });
    if (!enlace || enlace.expiresAt.getTime() <= this.reloj() || !enlace.client.activo) {
      throw ENLACE_VENCIDO();
    }
    // De qué cuenta es, enmascarado: quien abre un enlace que le mandó otra persona ve que no es
    // su documento. Quien tiene el token ya controla la cuenta: no revela nada nuevo.
    return {
      estado: 'VIGENTE',
      tipoDoc: enlace.client.tipoDoc,
      documento: enmascararDocumento(enlace.client.documento),
    };
  }

  /**
   * Cambia la contraseña con el enlace del correo y entra (ADR-038). El enlace sirve una vez:
   * se borra con los demás del cliente. Se cierran sus sesiones (quien tenía la contraseña vieja
   * queda afuera) y se ponen en cero sus intentos, como cuando el admin la borra.
   */
  async restablecer(
    token: string,
    contrasena: string,
    contexto: Contexto,
  ): Promise<Resultado<EstadoIdentificacion>> {
    const intento = await this.limitador.consumir([
      { regla: REGLAS.restablecerIp, valor: agruparIp(contexto.ip) },
    ]);
    const tokenHash = sha256(token);
    const enlace = await this.bd.clientPasswordReset.findUnique({
      where: { tokenHash },
      select: {
        expiresAt: true,
        client: {
          select: { id: true, activo: true, email: true, nombre: true, documento: true },
        },
      },
    });
    if (!enlace || enlace.expiresAt.getTime() <= this.reloj() || !enlace.client.activo) {
      throw ENLACE_VENCIDO();
    }
    const { client: cliente } = enlace;
    // Una contraseña rechazada no gasta el intento: el cliente prueba otra con el mismo enlace.
    await this.revisarContrasenaNueva(
      contrasena,
      { correo: cliente.email, nombre: cliente.nombre, documento: cliente.documento },
      intento,
    );
    const hash = await hashContrasena(contrasena);
    const hecho = await this.conCliente([], async (tx) => {
      // El cliente primero, como en el resto de la identificación y en el panel: el mismo orden
      // de bloqueo no deja esperas cruzadas.
      const fila = await this.bloquearCliente(tx, cliente.id, 'actualizar');
      // El enlace, con la fila del cliente ya tomada: dos usos a la vez no pasan los dos.
      const vigente = await tx.$queryRaw<{ expiresAt: Date }[]>`
        SELECT "expiresAt" FROM "ClientPasswordReset"
        WHERE "tokenHash" = ${tokenHash} AND "clientId" = ${cliente.id}::uuid
        FOR UPDATE`;
      const ahora = this.reloj();
      const enlaceVigente = vigente[0];
      if (!fila?.activo || !enlaceVigente || enlaceVigente.expiresAt.getTime() <= ahora) {
        throw ENLACE_VENCIDO();
      }
      await tx.clientPasswordReset.deleteMany({ where: { clientId: cliente.id } });
      await tx.client.update({
        where: { id: cliente.id },
        // `contrasenaAt` marca desde cuándo se ven sus conversaciones (ADR-037). Cambiarla con el
        // enlace las conserva (decisión del usuario, context/12 B92); solo si no tenía (el admin
        // la borró o nunca la creó) empieza aquí, como al crearla.
        data: {
          contrasenaHash: hash,
          ...(fila.contrasenaHash === null ? { contrasenaAt: new Date(ahora) } : {}),
        },
        select: { id: true },
      });
      const { count: sesionesCerradas } = await tx.clientSession.updateMany({
        where: { clientId: cliente.id, revokedAt: null },
        data: { revokedAt: new Date(ahora) },
      });
      const intentosFallidos = await this.reiniciarIntentos(tx, cliente.id);
      await this.auditoria.registrarCambio(
        {
          actorId: null,
          accion: 'cliente.contrasena_restablecida',
          entidad: 'Client',
          entidadId: cliente.id,
          antes: { tieneContrasena: fila.contrasenaHash !== null, intentosFallidos },
          despues: { tieneContrasena: true, intentosFallidos: 0, sesionesCerradas },
          // La IP del cliente no queda en una tabla que no se puede borrar (Ley 1581).
          ip: null,
        },
        tx,
      );
      // La de esta cookie, si es de otro cliente (las suyas ya se cerraron arriba).
      await this.cerrar(tx, contexto.token);
      const sesion = await this.crearSesion(tx, cliente.id, fila.priceListId, contexto);
      return { token: sesion.token, email: fila.email };
    });
    void this.correo.enviarAvisoContrasenaCambiada(hecho.email).catch((error: unknown) => {
      this.registro.error(
        `No se pudo enviar el aviso de contraseña cambiada del cliente ${cliente.id}: ${(error as Error).name}`,
      );
    });
    return { respuesta: { estado: 'ACCESO' }, galleta: this.galleta(hecho.token) };
  }

  async salir(contexto: Contexto): Promise<Resultado<{ ok: true }>> {
    await this.cerrar(this.bd, contexto.token);
    return { respuesta: { ok: true }, galleta: 'borrar' };
  }

  /**
   * Lo que la web muestra al cargar. Lleva el nombre del cliente para que Offi lo salude
   * (context/12 B55). No lleva el correo, el documento ni la lista.
   */
  async estado(token: string | null): Promise<SesionCliente> {
    const sesion = await this.sesiones.sesionValidada(token);
    if (!sesion) return { estado: 'SIN_SESION' };
    // Derivada del id (no del token) y corta: no sirve para entrar ni para ubicar la sesión.
    const huella = sha256(
      `huella-sesion:${sesion.id}:${sesion.priceListId}:${sesion.clienteVerificadoId}`,
    ).slice(0, 16);
    const cliente = await this.bd.client.findUnique({
      where: { id: sesion.clienteVerificadoId },
      select: { nombre: true },
    });
    if (!cliente) return { estado: 'SIN_SESION' };
    return {
      estado: 'ACCESO',
      nombre: cliente.nombre,
      huella,
      etiqueta: this.huellas.etiquetaCliente(sesion.clienteVerificadoId),
      autorizacionPendiente: sesion.autorizacionPendiente === true,
    };
  }

  /**
   * Acepta la autorización vigente y decide la casilla del seguimiento (B94 punto 20). Solo
   * cambia algo si el cliente no había aceptado ninguna: si ya tiene una (otra pestaña la aceptó)
   * devuelve el estado sin tocar nada, así una pestaña vieja no retira el seguimiento sin querer;
   * retirarlo después es una acción del panel. Con límite por sesión; sin sesión, 401.
   */
  async aceptarAutorizacion(
    token: string | null,
    versiones: { autorizacion: string; seguimiento: string | null },
  ): Promise<SesionCliente> {
    const sesion = await this.sesiones.sesionValidada(token);
    if (!sesion) throw new ErrorApi(401, 'sin_sesion', 'Identifíquese para continuar.');
    await this.limitador.consumir([{ regla: REGLAS.autorizacionSesion, valor: sesion.id }]);
    const ahora = new Date(this.reloj());
    await this.bd.$transaction(async (tx) => {
      // En fila: dos aceptaciones a la vez (o una supresión) no se pisan.
      const filas = await tx.$queryRaw<
        {
          habeasDataVersion: string | null;
          seguimientoVersion: string | null;
          seguimientoAt: Date | null;
        }[]
      >`
        SELECT "habeasDataVersion", "seguimientoVersion", "seguimientoAt" FROM "Client"
        WHERE id = ${sesion.clienteVerificadoId}::uuid FOR UPDATE`;
      const fila = filas[0];
      if (!fila) throw new ErrorApi(401, 'sin_sesion', 'Identifíquese para continuar.');
      if (autorizacionAceptada(fila.habeasDataVersion)) return;
      const antes = {
        habeasDataVersion: fila.habeasDataVersion,
        seguimientoVersion: fila.seguimientoVersion,
      };
      // Si ya tenía el seguimiento vigente, se conserva desde cuándo: lo de ese tiempo sigue
      // siendo suyo con nombre.
      const seguimientoAt =
        versiones.seguimiento === null ? null : fila.seguimientoAt ? fila.seguimientoAt : ahora;
      const despues = await tx.client.update({
        where: { id: sesion.clienteVerificadoId },
        data: {
          habeasDataAt: ahora,
          habeasDataVersion: versiones.autorizacion,
          seguimientoAt,
          seguimientoVersion: versiones.seguimiento,
        },
        select: { habeasDataVersion: true, seguimientoVersion: true },
      });
      // Sin el seguimiento, lo guardado antes con su nombre deja de ser suyo.
      if (versiones.seguimiento === null)
        await desvincularSeguimiento(tx, sesion.clienteVerificadoId);
      await this.auditoria.registrarCambio(
        {
          actorId: null,
          accion: 'cliente.autorizacion_aceptada',
          entidad: 'Client',
          entidadId: sesion.clienteVerificadoId,
          antes,
          despues,
          ip: null,
        },
        tx,
      );
    });
    return this.estado(token);
  }

  /**
   * Límite por IP, Turnstile y límites del documento, en ese orden: sin resolver Turnstile,
   * nadie gasta los intentos del documento de otro. Devuelve los ids de los del documento.
   */
  private async limitarDocumento(
    datos: Identificacion,
    turnstile: string,
    contexto: Contexto,
    reglaIp: (typeof REGLAS)[keyof typeof REGLAS],
    accion: AccionTurnstile,
  ): Promise<string[]> {
    const ip = agruparIp(contexto.ip);
    await this.limitador.consumir([{ regla: reglaIp, valor: ip }]);
    await this.exigirTurnstile(turnstile, contexto.ip, accion);
    return this.consumirDocumento(datos, ip);
  }

  /** Los intentos del documento: desde esta conexión y en total. */
  private consumirDocumento(datos: Identificacion, ip: string): Promise<string[]> {
    const documento = `${datos.tipoDoc}:${datos.documento}`;
    return this.limitador.consumir([
      { regla: REGLAS.identificarDocumento, valor: `${documento}|${ip}` },
      { regla: REGLAS.identificarDocumentoTotal, valor: documento },
    ]);
  }

  /**
   * La contraseña nueva del cliente (docs/03 §42): sin apoyarse en la empresa, su nombre, su
   * correo o su documento, y que no aparezca en filtraciones conocidas.
   */
  private async revisarContrasenaNueva(
    contrasena: string,
    cliente: { correo: string; nombre: string; documento: string },
    /** Los intentos que se devuelven si la contraseña no sirve o no se pudo revisar. */
    devolver: readonly string[],
  ): Promise<void> {
    try {
      await this.exigirContrasenaNueva(contrasena, cliente);
    } catch (error) {
      await this.limitador.liberar(devolver).catch(() => undefined);
      throw error;
    }
  }

  private async exigirContrasenaNueva(
    contrasena: string,
    cliente: { correo: string; nombre: string; documento: string },
  ): Promise<void> {
    const palabras = [
      ...palabrasDelContexto(cliente.correo, cliente.nombre),
      normalizarParaComparar(cliente.documento),
    ];
    if (quedaCortaSinContexto(contrasena, palabras, MIN_CONTRASENA_CLIENTE)) {
      throw new ErrorApi(
        400,
        'contrasena_adivinable',
        'La contraseña se apoya en palabras fáciles de adivinar (la empresa, la ciudad, su ' +
          `nombre, su correo o su documento). Sin ellas debe tener al menos ${MIN_CONTRASENA_CLIENTE} ` +
          'caracteres.',
      );
    }
    if (await this.filtradas.filtrada(contrasena)) {
      throw new ErrorApi(
        400,
        'contrasena_filtrada',
        'Esta contraseña aparece en filtraciones de datos conocidas. Elija otra.',
      );
    }
  }

  /**
   * Pone en cero las contraseñas equivocadas del día y los intentos con su documento desde
   * cualquier conexión, como «Poner en cero» del panel. Devuelve cuántas equivocadas contaba.
   */
  private async reiniciarIntentos(tx: Transaccion, clienteId: string): Promise<number> {
    const doc = await tx.client.findUniqueOrThrow({
      where: { id: clienteId },
      select: { tipoDoc: true, documento: true },
    });
    const { usados } = await this.limitador.estado(REGLAS.contrasenaFallidaTotal, clienteId, tx);
    await this.limitador.reiniciar(REGLAS.contrasenaFallidaTotal, clienteId, tx);
    await this.limitador.reiniciar(
      REGLAS.identificarDocumentoTotal,
      `${doc.tipoDoc}:${doc.documento}`,
      tx,
    );
    return usados;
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

  /**
   * El cliente con su fila bloqueada hasta el fin de la transacción, o `null` si no existe.
   * `compartir` para entrar; `actualizar` para escribir la contraseña (dos a la vez no se pisan).
   */
  private async bloquearCliente(
    tx: Transaccion,
    id: string,
    modo: 'compartir' | 'actualizar' = 'compartir',
  ): Promise<ClienteBloqueado | null> {
    const filas =
      modo === 'actualizar'
        ? await tx.$queryRaw<ClienteBloqueado[]>`
          SELECT email, activo, "priceListId", "contrasenaHash"
          FROM "Client" WHERE id = ${id}::uuid
          FOR UPDATE`
        : await tx.$queryRaw<ClienteBloqueado[]>`
          SELECT email, activo, "priceListId", "contrasenaHash"
          FROM "Client" WHERE id = ${id}::uuid
          FOR SHARE`;
    return filas[0] ?? null;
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

  /** Sesión del cliente con su lista; `otpVerificadoAt` marca que entró con su contraseña. */
  private async crearSesion(
    tx: Consultas,
    clientId: string,
    priceListId: string,
    contexto: Contexto,
  ): Promise<{ id: string; token: string }> {
    const token = nuevoToken();
    const ahora = this.reloj();
    const sesion = await tx.clientSession.create({
      data: {
        clientId,
        priceListId,
        otpVerificadoAt: new Date(ahora),
        tokenHash: sha256(token),
        expiresAt: new Date(ahora + VIGENCIA_SESION_MS),
        // Con el reloj de la API, no con el de la BD: la inactividad se mide con el mismo.
        ultimoUsoAt: new Date(ahora),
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
