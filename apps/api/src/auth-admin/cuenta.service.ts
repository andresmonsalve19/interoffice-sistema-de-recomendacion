import { createHmac, hkdfSync, randomInt, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { type ClientePrisma, Prisma } from '@interoffice/db';
import { enmascararCorreo } from '@interoffice/shared';
import { cifrar, descifrar } from '../comun/cifrado.js';
import { ErrorApi } from '../comun/error-api.js';
import { ENTORNO, PRISMA, RELOJ, type Reloj } from '../configuracion.js';
import type { Entorno } from '../entorno.js';
import {
  AuthAdminService,
  contextoTotp,
  EMISOR_TOTP,
  type Contexto,
  type SesionAdmin,
} from './auth-admin.service.js';
import { CORREO_ADMIN, type CorreoAdmin } from './correo-admin.js';
import { LIMITES_LOGIN, type LimitesLogin, REGLAS_LOGIN } from './limites.js';
import { base32, nuevoSecretoTotp, uriOtpauth, verificarTotp } from './totp.js';

/** Minutos que sirve el código enviado al correo nuevo. */
export const MINUTOS_CODIGO_CORREO = 15;
/** Códigos equivocados antes de descartar el cambio de correo pendiente. */
export const MAX_FALLOS_CODIGO_CORREO = 5;
/** Minutos para escanear el QR de la app nueva y confirmar su código. */
export const MINUTOS_APP_NUEVA = 10;

/**
 * La huella del código del correo nuevo: HMAC con una clave derivada de `MASTER_KEY` y atada al
 * admin (docs/03 §15). Con un millón de códigos posibles, un SHA-256 sin clave se invierte al
 * instante con una copia de la BD.
 */
function hashCodigo(maestra: Buffer, adminId: string, codigo: string): string {
  const clave = Buffer.from(hkdfSync('sha256', maestra, Buffer.alloc(0), 'correo-admin', 32));
  return createHmac('sha256', clave).update(`${adminId}:${codigo}`, 'utf8').digest('hex');
}

function igualesHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && timingSafeEqual(x, y);
}

const sinCambioPendiente = () =>
  new ErrorApi(409, 'sin_cambio_pendiente', 'No hay un cambio pendiente. Empiece de nuevo.');

/** Lo que muestra «Mi cuenta». */
export interface MiCuenta {
  nombre: string;
  correo: string;
  ultimoIngreso: string | null;
  creada: string;
  appConfigurada: string | null;
  codigosRestantes: number;
  /** Correo nuevo esperando el código (el propio, sin enmascarar), o `null`. */
  correoPendiente: string | null;
}

/**
 * La cuenta propia en el panel (docs/11 etapa 7): nombre, correo con código al correo nuevo y
 * cambio de app autenticadora. Las cuentas se siguen creando solo desde la consola.
 */
@Injectable()
export class CuentaService {
  private readonly registro = new Logger(CuentaService.name);

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(ENTORNO) private readonly entorno: Entorno,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(LIMITES_LOGIN) private readonly limites: LimitesLogin,
    @Inject(CORREO_ADMIN) private readonly correo: CorreoAdmin,
    @Inject(AuthAdminService) private readonly auth: AuthAdminService,
  ) {}

  private ahora() {
    return new Date(this.reloj());
  }

  async leer(sesion: SesionAdmin): Promise<MiCuenta> {
    const fila = await this.bd.adminUser.findUnique({
      where: { id: sesion.adminId },
      select: {
        nombre: true,
        email: true,
        ultimoLoginAt: true,
        createdAt: true,
        totpActivadoAt: true,
        recoveryCodesHash: true,
        correoNuevo: true,
        correoNuevoVence: true,
      },
    });
    if (!fila) throw new ErrorApi(401, 'no_autenticado', 'Inicie sesión.');
    const vigente = fila.correoNuevoVence !== null && fila.correoNuevoVence > this.ahora();
    return {
      nombre: fila.nombre,
      correo: fila.email,
      ultimoIngreso: fila.ultimoLoginAt?.toISOString() ?? null,
      creada: fila.createdAt.toISOString(),
      appConfigurada: fila.totpActivadoAt?.toISOString() ?? null,
      codigosRestantes: fila.recoveryCodesHash.length,
      correoPendiente: vigente ? fila.correoNuevo : null,
    };
  }

  /**
   * Guarda el nombre de una vez. Si el correo cambia, no lo cambia todavía: envía un código al
   * correo nuevo, que se confirma con `confirmarCorreo` (decisión del usuario, docs/11 §5).
   */
  async guardarDatos(
    sesion: SesionAdmin,
    datos: { nombre: string; correo: string },
    contexto: Contexto,
  ): Promise<MiCuenta> {
    const actual = await this.bd.adminUser.findUnique({
      where: { id: sesion.adminId },
      select: { nombre: true, email: true },
    });
    if (!actual) throw new ErrorApi(401, 'no_autenticado', 'Inicie sesión.');
    if (datos.nombre !== actual.nombre) {
      await this.bd.adminUser.update({
        where: { id: sesion.adminId },
        data: { nombre: datos.nombre },
      });
      await this.auth.auditarCuenta(
        {
          actorId: sesion.adminId,
          accion: 'admin.nombre_cambiado',
          entidadId: sesion.adminId,
          despues: { nombre: datos.nombre },
        },
        contexto,
      );
    }
    if (datos.correo !== actual.email) await this.pedirCorreoNuevo(sesion, datos.correo, contexto);
    return this.leer(sesion);
  }

  private async pedirCorreoNuevo(sesion: SesionAdmin, correo: string, contexto: Contexto) {
    const otro = await this.bd.adminUser.findUnique({
      where: { email: correo },
      select: { id: true },
    });
    if (otro) {
      throw new ErrorApi(409, 'correo_en_uso', 'Ese correo ya es de otra cuenta del panel.');
    }
    // Cada envío gasta un correo: con tope por cuenta, nadie usa el panel para llenar un buzón.
    await this.limites.consumir([{ regla: REGLAS_LOGIN.codigoCorreo, valor: sesion.adminId }]);
    const codigo = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const vence = new Date(this.ahora().getTime() + MINUTOS_CODIGO_CORREO * 60_000);
    await this.bd.adminUser.update({
      where: { id: sesion.adminId },
      data: {
        correoNuevo: correo,
        correoNuevoCodigo: hashCodigo(this.entorno.MASTER_KEY, sesion.adminId, codigo),
        correoNuevoVence: vence,
        correoNuevoFallos: 0,
      },
    });
    try {
      await this.correo.enviarCodigoCorreoNuevo(correo, codigo, MINUTOS_CODIGO_CORREO);
    } catch (error) {
      await this.descartarCorreo(sesion.adminId);
      this.registro.error(`No se pudo enviar el código al correo nuevo (${tipoDe(error)}).`);
      throw new ErrorApi(
        503,
        'correo_no_enviado',
        'No se pudo enviar el código al correo nuevo. Intente de nuevo en unos minutos.',
      );
    }
    await this.auth.auditarCuenta(
      {
        actorId: sesion.adminId,
        accion: 'admin.correo_codigo_enviado',
        entidadId: sesion.adminId,
        despues: { correoNuevo: enmascararCorreo(correo) },
      },
      contexto,
    );
  }

  private descartarCorreo(adminId: string) {
    return this.bd.adminUser.update({
      where: { id: adminId },
      data: {
        correoNuevo: null,
        correoNuevoCodigo: null,
        correoNuevoVence: null,
        correoNuevoFallos: 0,
      },
    });
  }

  /** Deja de esperar el código: el correo sigue igual. */
  async cancelarCorreo(sesion: SesionAdmin, contexto: Contexto): Promise<MiCuenta> {
    await this.descartarCorreo(sesion.adminId);
    await this.auth.auditarCuenta(
      {
        actorId: sesion.adminId,
        accion: 'admin.correo_cambio_cancelado',
        entidadId: sesion.adminId,
      },
      contexto,
    );
    return this.leer(sesion);
  }

  /**
   * El código del correo nuevo: si acierta, la cuenta entra con ese correo desde ya y el anterior
   * recibe un aviso. A los 5 códigos equivocados se descarta el cambio.
   */
  async confirmarCorreo(
    sesion: SesionAdmin,
    codigo: string,
    contexto: Contexto,
  ): Promise<MiCuenta> {
    const ahora = this.ahora();
    const resultado = await this.bd
      .$transaction(async (tx) => {
        const [fila] = await tx.$queryRaw<
          {
            email: string;
            correoNuevo: string | null;
            correoNuevoCodigo: string | null;
            correoNuevoVence: Date | null;
            correoNuevoFallos: number;
          }[]
        >`SELECT "email", "correoNuevo", "correoNuevoCodigo", "correoNuevoVence", "correoNuevoFallos"
        FROM "AdminUser" WHERE id = ${sesion.adminId}::uuid FOR UPDATE`;
        if (!fila?.correoNuevo || !fila.correoNuevoCodigo || !fila.correoNuevoVence) {
          return { tipo: 'sin_pendiente' } as const;
        }
        if (fila.correoNuevoVence <= ahora) {
          await tx.adminUser.update({
            where: { id: sesion.adminId },
            data: {
              correoNuevo: null,
              correoNuevoCodigo: null,
              correoNuevoVence: null,
              correoNuevoFallos: 0,
            },
          });
          return { tipo: 'vencido' } as const;
        }
        if (
          !igualesHex(
            hashCodigo(this.entorno.MASTER_KEY, sesion.adminId, codigo),
            fila.correoNuevoCodigo,
          )
        ) {
          const fallos = fila.correoNuevoFallos + 1;
          await tx.adminUser.update({
            where: { id: sesion.adminId },
            data:
              fallos >= MAX_FALLOS_CODIGO_CORREO
                ? {
                    correoNuevo: null,
                    correoNuevoCodigo: null,
                    correoNuevoVence: null,
                    correoNuevoFallos: 0,
                  }
                : { correoNuevoFallos: fallos },
          });
          return { tipo: 'equivocado', agotado: fallos >= MAX_FALLOS_CODIGO_CORREO } as const;
        }
        const otro = await tx.adminUser.findUnique({
          where: { email: fila.correoNuevo },
          select: { id: true },
        });
        if (otro) return { tipo: 'en_uso' } as const;
        await tx.adminUser.update({
          where: { id: sesion.adminId },
          data: {
            email: fila.correoNuevo,
            correoNuevo: null,
            correoNuevoCodigo: null,
            correoNuevoVence: null,
            correoNuevoFallos: 0,
          },
        });
        // Cambió un dato de acceso: las demás sesiones se cierran (ASVS 7.4.3), como al cambiar la
        // contraseña.
        const { count } = await tx.adminSession.updateMany({
          where: { adminId: sesion.adminId, id: { not: sesion.sesionId }, revokedAt: null },
          data: { revokedAt: ahora },
        });
        return {
          tipo: 'cambiado',
          anterior: fila.email,
          nuevo: fila.correoNuevo,
          cerradas: count,
        } as const;
      })
      .catch((error: unknown) => {
        // Otra cuenta tomó el correo entre la revisión y el cambio (índice único).
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          return { tipo: 'en_uso' } as const;
        }
        throw error;
      });
    switch (resultado.tipo) {
      case 'sin_pendiente':
        throw sinCambioPendiente();
      case 'vencido':
        throw new ErrorApi(410, 'codigo_vencido', 'El código venció. Guarde el correo de nuevo.');
      case 'en_uso':
        throw new ErrorApi(409, 'correo_en_uso', 'Ese correo ya es de otra cuenta del panel.');
      case 'equivocado':
        await this.auth.auditarCuenta(
          {
            actorId: sesion.adminId,
            accion: 'admin.correo_codigo_fallido',
            entidadId: sesion.adminId,
            despues: { descartado: resultado.agotado },
          },
          contexto,
        );
        throw resultado.agotado
          ? new ErrorApi(
              400,
              'codigo_agotado',
              'Escribió mal el código varias veces. Guarde el correo de nuevo para recibir otro.',
            )
          : new ErrorApi(400, 'codigo_incorrecto', 'El código no es correcto.');
      case 'cambiado':
        break;
    }
    await this.auth.auditarCuenta(
      {
        actorId: sesion.adminId,
        accion: 'admin.correo_cambiado',
        entidadId: sesion.adminId,
        despues: {
          antes: enmascararCorreo(resultado.anterior),
          despues: enmascararCorreo(resultado.nuevo),
          sesionesCerradas: resultado.cerradas,
        },
      },
      contexto,
    );
    // El cambio ya quedó y quedó en la auditoría: si el aviso no sale, se deja en el log.
    await this.correo
      .enviarAvisoCorreoCambiado(resultado.anterior, enmascararCorreo(resultado.nuevo))
      .catch((error: unknown) => {
        this.registro.error(`No se pudo avisar el cambio de correo (${tipoDe(error)}).`);
      });
    return this.leer(sesion);
  }

  /**
   * Paso 1 del cambio de app: un secreto nuevo, pendiente durante 10 minutos. La app de hoy sigue
   * sirviendo. La identidad ya se confirmó en la ruta (reautenticación o código de recuperación).
   */
  async nuevaApp(
    sesion: SesionAdmin,
    contexto: Contexto,
    confirmada:
      { metodo: 'reautenticacion' } | { metodo: 'codigo_recuperacion'; codigosRestantes: number },
  ) {
    const secreto = nuevoSecretoTotp();
    const vence = new Date(this.ahora().getTime() + MINUTOS_APP_NUEVA * 60_000);
    const { count } = await this.bd.adminUser.updateMany({
      where: { id: sesion.adminId, totpActivadoAt: { not: null } },
      data: {
        totpNuevoEnc: new Uint8Array(
          cifrar(this.entorno.MASTER_KEY, secreto, contextoAppNueva(sesion.adminId)),
        ),
        totpNuevoKeyVersion: this.entorno.MASTER_KEY_VERSION,
        totpNuevoVence: vence,
      },
    });
    if (count !== 1) {
      throw new ErrorApi(409, 'totp_sin_enrolar', 'Primero configure la app autenticadora.');
    }
    // La confirmación de identidad sirve para este cambio y nada más.
    if (confirmada.metodo === 'reautenticacion') {
      await this.bd.adminSession.updateMany({
        where: { id: sesion.sesionId },
        data: { reauthAt: null },
      });
    }
    await this.auth.auditarCuenta(
      {
        actorId: sesion.adminId,
        accion: 'admin.app_cambio_iniciado',
        entidadId: sesion.adminId,
        despues: confirmada,
      },
      contexto,
    );
    return {
      secreto: base32(secreto),
      uri: uriOtpauth(secreto, EMISOR_TOTP, sesion.correo),
      vence: vence.toISOString(),
    };
  }

  /**
   * Paso 2: el primer código de la app nueva la activa y la anterior deja de servir. El código
   * cuenta para el bloqueo como los demás del panel.
   */
  async activarApp(sesion: SesionAdmin, codigo: string, contexto: Contexto) {
    const ahora = this.ahora();
    const fila = await this.bd.adminUser.findUnique({
      where: { id: sesion.adminId },
      select: { totpNuevoEnc: true, totpNuevoKeyVersion: true, totpNuevoVence: true },
    });
    if (!fila?.totpNuevoEnc || !fila.totpNuevoVence || fila.totpNuevoVence <= ahora) {
      throw sinCambioPendiente();
    }
    if (fila.totpNuevoKeyVersion !== this.entorno.MASTER_KEY_VERSION) {
      throw new Error('El secreto TOTP nuevo está cifrado con otra versión de MASTER_KEY');
    }
    const enc = fila.totpNuevoEnc;
    const secreto = descifrar(this.entorno.MASTER_KEY, enc, contextoAppNueva(sesion.adminId));
    const paso = await this.auth.verificarConIntento(sesion, contexto, 'cambio_app_totp', () =>
      Promise.resolve(verificarTotp(secreto, codigo, this.reloj())),
    );
    // Se cifra de nuevo con el contexto del secreto activo: el pendiente no sirve como activo.
    const activo = cifrar(this.entorno.MASTER_KEY, secreto, contextoTotp(sesion.adminId));
    const cerradas = await this.bd.$transaction(async (tx) => {
      const { count } = await tx.adminUser.updateMany({
        where: {
          id: sesion.adminId,
          totpNuevoEnc: { equals: enc },
          totpNuevoVence: { gt: ahora },
        },
        data: {
          totpSecretEnc: new Uint8Array(activo),
          totpKeyVersion: this.entorno.MASTER_KEY_VERSION,
          totpUltimoPaso: paso,
          totpActivadoAt: ahora,
          totpNuevoEnc: null,
          totpNuevoKeyVersion: null,
          totpNuevoVence: null,
        },
      });
      if (count !== 1) return null;
      // Las demás sesiones se cierran (ASVS 7.4.3): quien tenga una abierta con la app vieja,
      // como un celular perdido, sale.
      const sesiones = await tx.adminSession.updateMany({
        where: { adminId: sesion.adminId, id: { not: sesion.sesionId }, revokedAt: null },
        data: { revokedAt: ahora },
      });
      return sesiones.count;
    });
    if (cerradas === null) throw sinCambioPendiente();
    await this.auth.auditarCuenta(
      {
        actorId: sesion.adminId,
        accion: 'admin.app_cambiada',
        entidadId: sesion.adminId,
        despues: { sesionesCerradas: cerradas },
      },
      contexto,
    );
    // Aviso al correo de la cuenta (ASVS 6.3.7); el cambio ya quedó: si no sale, va al log.
    await this.correo.enviarAvisoAppCambiada(sesion.correo).catch((error: unknown) => {
      this.registro.error(`No se pudo avisar el cambio de app (${tipoDe(error)}).`);
    });
    return this.leer(sesion);
  }
}

/** Contexto del cifrado del secreto pendiente: distinto del activo (AES-GCM con AAD). */
const contextoAppNueva = (adminId: string) => `AdminUser:totpNuevoEnc:${adminId}`;

function tipoDe(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}
