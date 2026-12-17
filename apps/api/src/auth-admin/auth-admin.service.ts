import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { cifrar, descifrar } from '../comun/cifrado.js';
import { ErrorApi } from '../comun/error-api.js';
import { ENTORNO, RELOJ, type Reloj } from '../configuracion.js';
import type { Entorno } from '../entorno.js';
import { agruparIp } from '../identificacion/ip.js';
import { ErrorLimite } from '../identificacion/limitador.js';
import type { VerificadorTurnstile } from '../identificacion/turnstile.js';
import {
  hashCodigoRecuperacion,
  nuevosCodigosRecuperacion,
  nuevoToken,
  sha256,
} from './codigos.js';
import {
  palabrasDelContexto,
  quedaCortaSinContexto,
  VERIFICADOR_FILTRADAS,
  type VerificadorFiltradas,
} from './contrasena-segura.js';
import { hashContrasena, MIN_CONTRASENA, verificarContrasena } from './contrasenas.js';
import { LIMITES_LOGIN, type LimitesLogin, REGLAS_LOGIN, TURNSTILE_LOGIN } from './limites.js';
import {
  REPOSITORIO_AUTH,
  REGLA_BLOQUEO_ORIGINAL,
  type ReglaBloqueo,
  type AdminGuardado,
  type EventoAuditoria,
  type RepositorioAuthAdmin,
} from './repositorio.js';
import { base32, nuevoSecretoTotp, uriOtpauth, verificarTotp } from './totp.js';

/** Para completar el segundo paso (código o enrolamiento) después de la contraseña. */
export const VIGENCIA_PENDIENTE_MS = 10 * 60_000;
/** docs/03 §2: 30 min de inactividad y 8 h absolutas. */
export const INACTIVIDAD_MS = 30 * 60_000;
export const VIGENCIA_MAXIMA_MS = 8 * 60 * 60_000;
/** docs/03 §2: la reautenticación (contraseña + TOTP) sirve 5 min para acciones sensibles. */
export const VIGENCIA_REAUTENTICACION_MS = 5 * 60_000;
/**
 * Los tiempos y el bloqueo que rigen (Configuración, ADR-042). Las constantes de arriba son los
 * originales y el máximo: el panel solo los endurece.
 */
export interface PoliticaSeguridadAdmin {
  inactividadMs: number;
  vigenciaMaximaMs: number;
  reautenticacionMs: number;
  pendienteMs: number;
  bloqueo: ReglaBloqueo;
}

export const POLITICA_ORIGINAL: PoliticaSeguridadAdmin = {
  inactividadMs: INACTIVIDAD_MS,
  vigenciaMaximaMs: VIGENCIA_MAXIMA_MS,
  reautenticacionMs: VIGENCIA_REAUTENTICACION_MS,
  pendienteMs: VIGENCIA_PENDIENTE_MS,
  bloqueo: REGLA_BLOQUEO_ORIGINAL,
};

/** De dónde sale la política: los ajustes en la app; los originales en las pruebas de HTTP. */
export interface FuentePolitica {
  leer(): Promise<PoliticaSeguridadAdmin>;
}
export const FUENTE_POLITICA = Symbol('FUENTE_POLITICA');

/** La última actividad se guarda como mucho una vez por minuto (no una escritura por clic). */
const INTERVALO_TOQUE_MS = 60_000;
export const EMISOR_TOTP = 'Interoffice Admin';

/** Qué sesión exige una ruta del admin. */
export type NivelAcceso = 'publico' | 'pendiente' | 'completa';

/** La sesión validada, tal como la ven los controladores. */
export interface SesionAdmin {
  sesionId: string;
  adminId: string;
  nombre: string;
  /** El correo con que ingresa: el menú de la cuenta del panel lo muestra bajo el nombre. */
  correo: string;
  /** ¿Ya pasó el segundo factor? */
  mfa: boolean;
  /** Última reautenticación de esta sesión (contraseña + TOTP), si hubo y no se gastó. */
  reautenticadaAt: Date | null;
  /** Vencimiento absoluto (8 h desde el ingreso; 10 min la pendiente). */
  expiraAt: Date;
}

export interface Contexto {
  ip: string;
  userAgent: string;
  /** Correo con el que se pasó por Cloudflare Access (8.2); solo va a la auditoría del ingreso. */
  correoAccess?: string;
}

export interface SesionEmitida {
  token: string;
  segundos: number;
}

/** El mismo mensaje para correo inexistente, contraseña o código errados y cuenta bloqueada. */
function credencialesInvalidas() {
  return new ErrorApi(
    401,
    'credenciales_invalidas',
    'Correo, contraseña o código incorrectos. Tras varios intentos fallidos deberá esperar un tiempo.',
  );
}

/**
 * Hash de una contraseña al azar: cuando el correo no existe, la cuenta está inactiva o
 * bloqueada, se verifica contra él para que la respuesta tarde lo mismo que con un correo real.
 */
let hashFicticio: Promise<string> | undefined;
function verificarFicticio(contrasena: string) {
  hashFicticio ??= hashContrasena(randomBytes(32).toString('base64'));
  return hashFicticio.then((hash) => verificarContrasena(hash, contrasena));
}

export const contextoTotp = (adminId: string) => `AdminUser:totpSecretEnc:${adminId}`;

/** La cola de argon2 estaba llena: la contraseña no llegó a verificarse (contrasenas.ts). */
const esServicioOcupado = (error: unknown) =>
  error instanceof ErrorApi && error.codigo === 'servicio_ocupado';

@Injectable()
export class AuthAdminService {
  private readonly registro = new Logger(AuthAdminService.name);

  constructor(
    @Inject(REPOSITORIO_AUTH) private readonly repositorio: RepositorioAuthAdmin,
    @Inject(ENTORNO) private readonly entorno: Entorno,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(LIMITES_LOGIN) private readonly limites: LimitesLogin,
    @Inject(TURNSTILE_LOGIN) private readonly turnstile: VerificadorTurnstile,
    @Inject(VERIFICADOR_FILTRADAS) private readonly filtradas: VerificadorFiltradas,
    @Inject(FUENTE_POLITICA) private readonly fuente: FuentePolitica,
  ) {}

  /** La política vigente; se vuelve a leer al entrar y en cada solicitud con sesión. */
  private politica: PoliticaSeguridadAdmin = POLITICA_ORIGINAL;

  /** Lee la política; si la BD no responde, sigue la última leída (nunca una más floja). */
  private async refrescar(): Promise<void> {
    try {
      this.politica = await this.fuente.leer();
    } catch {
      // La solicitud seguirá y fallará en la BD si de verdad no hay conexión.
    }
  }

  /** Lo que el panel necesita para avisar antes del cierre por inactividad. */
  inactividadMs(): number {
    return this.politica.inactividadMs;
  }

  private ahora() {
    return new Date(this.reloj());
  }

  private auditar(evento: Omit<EventoAuditoria, 'ip'>, contexto: Contexto) {
    return this.repositorio.auditar({ ...evento, ip: contexto.ip });
  }

  /**
   * Primer paso: correo y contraseña. Deja una sesión pendiente (10 min) que solo sirve para
   * el código TOTP, un código de recuperación o, si aún no lo tiene, enrolar el TOTP.
   *
   * Los fallos se cuentan por correo y conexión, con un tope diario por correo (limites.ts),
   * exista o no la cuenta: la respuesta no delata qué correos son de un admin. No alimentan el
   * bloqueo progresivo de la cuenta, que queda para quien ya tiene una sesión (códigos y
   * reautenticación): quien solo conoce el correo no bloquea la cuenta desde su conexión. El
   * tope diario sí puede llenarlo (docs/03 §11); la consola lo levanta (`admin desbloquear`).
   */
  async login(
    correo: string,
    contrasena: string,
    turnstile: string,
    contexto: Contexto,
  ): Promise<SesionEmitida & { siguientePaso: 'totp' | 'enrolar_totp' }> {
    await this.refrescar();
    const ip = agruparIp(contexto.ip);
    await this.limites.consumir([{ regla: REGLAS_LOGIN.ip, valor: ip }]);
    if (!(await this.turnstile.verificar(turnstile, contexto.ip, 'admin-login'))) {
      throw new ErrorApi(
        403,
        'turnstile_invalido',
        'No pudimos comprobar que no es un robot. Recargue la página e intente de nuevo.',
      );
    }

    // Después de Turnstile: sin resolverlo, nadie gasta los intentos de la cuenta de otro.
    const admin = await this.repositorio.buscarPorCorreo(correo);
    let fallos: string[];
    try {
      fallos = await this.limites.consumir([
        { regla: REGLAS_LOGIN.falloCuentaIp, valor: `${correo}|${ip}` },
        { regla: REGLAS_LOGIN.falloCuenta, valor: correo },
      ]);
    } catch (error) {
      // Solo el tope diario deja la cuenta sin login desde toda conexión: eso se audita.
      if (
        admin &&
        error instanceof ErrorLimite &&
        error.regla === REGLAS_LOGIN.falloCuenta.nombre
      ) {
        await this.avisarBloqueo(admin, 'limite_intentos', contexto);
      }
      throw error;
    }

    const ahora = this.ahora();
    let cuenta: AdminGuardado;
    try {
      cuenta = await this.verificarCredenciales(admin, contrasena, ahora, contexto);
    } catch (error) {
      // Con la cola de argon2 llena la contraseña no se probó: el intento no cuenta como fallo.
      if (esServicioOcupado(error)) await this.limites.liberar(fallos);
      throw error;
    }
    // La contraseña es correcta: no cuenta como fallo (el intento de la conexión sí).
    await this.limites.liberar(fallos);

    const token = nuevoToken();
    await this.repositorio.crearSesion({
      adminId: cuenta.id,
      tokenHash: sha256(token),
      lastSeenAt: ahora,
      expiresAt: new Date(ahora.getTime() + this.politica.pendienteMs),
      mfaVerificadaAt: null,
      ip: contexto.ip,
      userAgent: contexto.userAgent,
    });
    return {
      token,
      segundos: this.politica.pendienteMs / 1000,
      siguientePaso: cuenta.totpActivadoAt ? 'totp' : 'enrolar_totp',
    };
  }

  /**
   * Devuelve la cuenta si puede entrar con esa contraseña. Si no, audita el motivo y lanza el
   * mismo 401 en todos los casos, después de un argon2 (real o contra un hash ficticio): ni la
   * respuesta ni su demora dicen si el correo existe.
   */
  private async verificarCredenciales(
    admin: AdminGuardado | null,
    contrasena: string,
    ahora: Date,
    contexto: Contexto,
  ): Promise<AdminGuardado> {
    if (!admin?.activo) {
      await verificarFicticio(contrasena);
      await this.auditar(
        {
          actorId: admin?.id ?? null,
          accion: 'admin.login_fallido',
          entidadId: admin?.id ?? null,
          despues: { motivo: admin ? 'inactivo' : 'correo_desconocido' },
        },
        contexto,
      );
      throw credencialesInvalidas();
    }

    if (!this.puedeEntrarSinTotp(admin, ahora)) {
      await verificarFicticio(contrasena);
      await this.auditar(
        {
          actorId: admin.id,
          accion: 'admin.login_fallido',
          entidadId: admin.id,
          despues: { motivo: 'enrolamiento_vencido' },
        },
        contexto,
      );
      throw credencialesInvalidas();
    }

    // Bloqueada por fallos con una sesión (código TOTP, reautenticación): no se revisa la
    // contraseña, y la respuesta es la misma que con una contraseña errada.
    if (admin.lockedUntil && admin.lockedUntil > ahora) {
      await verificarFicticio(contrasena);
      await this.avisarBloqueo(admin, 'cuenta_bloqueada', contexto);
      throw credencialesInvalidas();
    }

    if (!(await verificarContrasena(admin.passwordHash, contrasena))) {
      await this.auditar(
        {
          actorId: admin.id,
          accion: 'admin.login_fallido',
          entidadId: admin.id,
          despues: { motivo: 'contrasena' },
        },
        contexto,
      );
      throw credencialesInvalidas();
    }
    return admin;
  }

  /** Segundo paso con el código de la app autenticadora. */
  async verificarTotp(sesion: SesionAdmin, codigo: string, contexto: Contexto) {
    const admin = await this.adminParaSegundoPaso(sesion, true);
    // Se descifra antes de contar el intento: una MASTER_KEY mal configurada da 500 sin dejar
    // fallos fantasma que terminen bloqueando a todos (auditoría de la 3.2).
    const totp = await this.secretoTotp(admin.id);
    const intento = await this.reservarSegundoPaso(admin, sesion, contexto);
    const paso = totp ? verificarTotp(totp.secreto, codigo, this.reloj()) : null;
    // El paso se marca como usado de forma atómica: el mismo código no sirve dos veces.
    if (paso === null || !(await this.repositorio.usarPasoTotp(admin.id, paso))) {
      await this.registrarFallo(admin, intento, 'totp', contexto, sesion);
      throw credencialesInvalidas();
    }
    return this.entrar(admin, sesion, contexto, { metodo: 'totp' });
  }

  /** Segundo paso con un código de recuperación (sirve una sola vez). */
  async usarCodigoRecuperacion(sesion: SesionAdmin, codigo: string, contexto: Contexto) {
    const admin = await this.adminParaSegundoPaso(sesion, true);
    const intento = await this.reservarSegundoPaso(admin, sesion, contexto);
    const restantes = await this.repositorio.consumirCodigo(
      admin.id,
      hashCodigoRecuperacion(codigo),
      this.ahora(),
    );
    if (restantes === null) {
      await this.registrarFallo(admin, intento, 'codigo_recuperacion', contexto, sesion);
      throw credencialesInvalidas();
    }
    const emitida = await this.entrar(admin, sesion, contexto, {
      metodo: 'codigo_recuperacion',
      codigosRestantes: restantes,
    });
    return { ...emitida, codigosRestantes: restantes };
  }

  /**
   * Enrolamiento, paso 1: genera un secreto nuevo (reemplaza el anterior si nunca se activó)
   * y devuelve lo que la app autenticadora necesita. No se puede si el TOTP ya está activo:
   * cambiarlo exige restablecer la cuenta desde la consola (`admin restablecer`).
   */
  async enrolarTotp(sesion: SesionAdmin, contexto: Contexto) {
    const admin = await this.adminParaSegundoPaso(sesion, false);
    const secreto = nuevoSecretoTotp();
    const cifrado = cifrar(this.entorno.MASTER_KEY, secreto, contextoTotp(admin.id));
    if (
      !(await this.repositorio.guardarTotpPendiente(
        admin.id,
        cifrado,
        this.entorno.MASTER_KEY_VERSION,
      ))
    ) {
      throw totpYaActivo();
    }
    await this.auditar(
      { actorId: admin.id, accion: 'admin.totp_enrolamiento_iniciado', entidadId: admin.id },
      contexto,
    );
    return { secreto: base32(secreto), uri: uriOtpauth(secreto, EMISOR_TOTP, admin.email) };
  }

  /**
   * Enrolamiento, paso 2: el primer código confirma que la app quedó bien configurada. Activa
   * el TOTP, entrega los 10 códigos de recuperación (se muestran UNA vez) y completa el ingreso.
   */
  async activarTotp(sesion: SesionAdmin, codigo: string, nueva: string, contexto: Contexto) {
    const admin = await this.adminParaSegundoPaso(sesion, false);
    const totp = await this.secretoTotp(admin.id);
    if (!totp) throw new ErrorApi(409, 'totp_sin_enrolar', 'Primero genere el código QR.');
    // Lo que sigue gasta dos Argon2 y una consulta a Pwned Passwords sin contar como fallo: con
    // tope por cuenta, quien insiste no llena la cola de Argon2 (auditoría de la 8.6).
    await this.limites.consumir([{ regla: REGLAS_LOGIN.contrasenaNueva, valor: admin.id }]);
    // La contraseña que entregó la consola no se queda (ASVS 6.4.1): se cambia al activar. Se
    // revisa y se calcula antes de reservar el intento, para que un rechazo no cuente como fallo.
    if (await verificarContrasena(admin.passwordHash, nueva)) {
      throw new ErrorApi(
        400,
        'contrasena_repetida',
        'La contraseña nueva debe ser distinta de la que le entregaron.',
      );
    }
    await this.revisarContrasenaNueva(admin, nueva);
    const hashNuevo = await hashContrasena(nueva);
    const intento = await this.reservarSegundoPaso(admin, sesion, contexto);
    const paso = verificarTotp(totp.secreto, codigo, this.reloj());
    if (paso === null) {
      await this.registrarFallo(admin, intento, 'totp', contexto, sesion);
      throw credencialesInvalidas();
    }
    const codigos = nuevosCodigosRecuperacion();
    const activado = await this.repositorio.activarTotp(
      admin.id,
      totp.enc,
      paso,
      codigos.map(hashCodigoRecuperacion),
      hashNuevo,
      this.ahora(),
    );
    if (!activado) {
      await this.repositorio.devolverIntento(admin.id);
      throw new ErrorApi(409, 'conflicto', 'El código QR cambió. Genérelo de nuevo.');
    }
    await this.auditar(
      {
        actorId: admin.id,
        accion: 'admin.totp_activado',
        entidadId: admin.id,
        despues: { contrasenaCambiada: true },
      },
      contexto,
    );
    const emitida = await this.entrar(admin, sesion, contexto, { metodo: 'totp_enrolado' });
    // Si alguien más tenía una sesión pendiente (p. ej. con la misma contraseña), ya no sirve.
    await this.repositorio.revocarPendientesDe(admin.id, this.ahora());
    return { ...emitida, codigosRecuperacion: codigos };
  }

  /**
   * Valida el token de la cookie. Revoca la sesión vencida por inactividad. Devuelve `null`
   * si no sirve, sin decir por qué (no hace falta y no se le da información a un atacante).
   * Con `tocar: false` no cuenta como actividad: lo usa el tablero en vivo (4.5), que revisa la
   * sesión cada pocos segundos y no debe mantenerla abierta sin que nadie la use.
   */
  async validarSesion(token: string, { tocar = true } = {}): Promise<SesionAdmin | null> {
    await this.refrescar();
    const guardada = await this.repositorio.buscarSesion(sha256(token));
    if (!guardada) return null;
    const ahora = this.ahora();
    if (guardada.revokedAt || guardada.expiresAt <= ahora || !guardada.admin.activo) return null;

    const mfa = guardada.mfaVerificadaAt !== null;
    // La duración máxima que rige hoy (Configuración, ADR-042) también vale para las sesiones ya
    // abiertas: acortarla cierra las que pasaron de ese tiempo.
    const expira =
      guardada.mfaVerificadaAt === null
        ? guardada.expiresAt
        : new Date(
            Math.min(
              guardada.expiresAt.getTime(),
              guardada.mfaVerificadaAt.getTime() + this.politica.vigenciaMaximaMs,
            ),
          );
    if (expira <= ahora) {
      await this.repositorio.revocarSesion(guardada.id, ahora);
      return null;
    }
    if (mfa) {
      const inactiva = ahora.getTime() - guardada.lastSeenAt.getTime();
      if (inactiva >= this.politica.inactividadMs) {
        await this.repositorio.revocarSesion(guardada.id, ahora);
        return null;
      }
      if (tocar && inactiva >= INTERVALO_TOQUE_MS) {
        await this.repositorio.tocarSesion(guardada.id, ahora);
      }
    }
    return {
      sesionId: guardada.id,
      adminId: guardada.adminId,
      nombre: guardada.admin.nombre,
      correo: guardada.admin.email,
      mfa,
      reautenticadaAt: guardada.reauthAt,
      expiraAt: expira,
    };
  }

  /** Hasta cuándo sirve la reautenticación de la sesión (null si no hay una vigente). */
  reautenticacionHasta(sesion: SesionAdmin): Date | null {
    if (!sesion.reautenticadaAt) return null;
    const hasta = sesion.reautenticadaAt.getTime() + this.politica.reautenticacionMs;
    return hasta > this.reloj() ? new Date(hasta) : null;
  }

  reautenticacionVigente(sesion: SesionAdmin): boolean {
    return this.reautenticacionHasta(sesion) !== null;
  }

  /**
   * Verifica un código de la persona contando el intento para el bloqueo, como la
   * reautenticación (Mi cuenta, etapa 7): reserva el intento, corre `verificar` y, si devuelve
   * `null`, registra el fallo (al quinto se bloquea la cuenta y se cierra esta sesión).
   */
  async verificarConIntento<T>(
    sesion: SesionAdmin,
    contexto: Contexto,
    motivo: string,
    verificar: () => Promise<T | null>,
  ): Promise<T> {
    const admin = await this.adminDeSesion(sesion);
    const intento = await this.reservarSegundoPaso(admin, sesion, contexto);
    const resultado = await verificar();
    if (resultado === null) {
      await this.registrarFallo(admin, intento, motivo, contexto, sesion);
      throw credencialesInvalidas();
    }
    await this.repositorio.limpiarIntentos(admin.id);
    return resultado;
  }

  /**
   * Confirma la identidad sin la app autenticadora, solo para cambiarla (Mi cuenta, etapa 7):
   * la contraseña y un código de recuperación, que se gasta. Cuenta para el bloqueo como la
   * reautenticación. Devuelve cuántos códigos quedan.
   */
  async confirmarSinApp(
    sesion: SesionAdmin,
    contrasena: string,
    codigo: string,
    contexto: Contexto,
  ): Promise<number> {
    const admin = await this.adminParaSegundoPaso(sesion, true);
    const intento = await this.reservarSegundoPaso(admin, sesion, contexto);
    if (!(await verificarContrasena(admin.passwordHash, contrasena))) {
      await this.registrarFallo(admin, intento, 'cambio_app_contrasena', contexto, sesion);
      throw credencialesInvalidas();
    }
    const restantes = await this.repositorio.consumirCodigo(
      admin.id,
      hashCodigoRecuperacion(codigo),
      this.ahora(),
    );
    if (restantes === null) {
      await this.registrarFallo(admin, intento, 'cambio_app_recuperacion', contexto, sesion);
      throw credencialesInvalidas();
    }
    await this.repositorio.limpiarIntentos(admin.id);
    return restantes;
  }

  /** Deja un evento de la cuenta en la auditoría (Mi cuenta, etapa 7). */
  auditarCuenta(evento: Omit<EventoAuditoria, 'ip'>, contexto: Contexto) {
    return this.auditar(evento, contexto);
  }

  /** Una reautenticación posterior a esto sigue vigente. */
  private reautenticadaDesde(ahora: Date): Date {
    return new Date(ahora.getTime() - this.politica.reautenticacionMs);
  }

  /**
   * Confirma contraseña y TOTP para una acción sensible (docs/03 §2). Cuenta para el bloqueo
   * como un ingreso: quien robó una sesión no puede adivinar la contraseña sin límite, y si
   * sus fallos bloquean la cuenta, esta sesión se cierra. No acepta códigos de recuperación.
   * Al acertar, **rota el token** (misma vigencia absoluta): una copia robada de la cookie no
   * recibe la ventana de 5 min (auditoría de la 3.3).
   */
  async reautenticar(
    sesion: SesionAdmin,
    contrasena: string,
    codigo: string,
    contexto: Contexto,
  ): Promise<SesionEmitida & { vigenteHasta: Date }> {
    const admin = await this.adminParaSegundoPaso(sesion, true);
    const totp = await this.secretoTotp(admin.id);
    const intento = await this.reservarSegundoPaso(admin, sesion, contexto);
    // La contraseña primero: si falla, el código TOTP no se gasta.
    if (!(await verificarContrasena(admin.passwordHash, contrasena))) {
      await this.registrarFallo(admin, intento, 'reautenticacion_contrasena', contexto, sesion);
      throw credencialesInvalidas();
    }
    const paso = totp ? verificarTotp(totp.secreto, codigo, this.reloj()) : null;
    if (paso === null || !(await this.repositorio.usarPasoTotp(admin.id, paso))) {
      await this.registrarFallo(admin, intento, 'reautenticacion_totp', contexto, sesion);
      throw credencialesInvalidas();
    }
    const ahora = this.ahora();
    await this.repositorio.limpiarIntentos(admin.id);
    const token = nuevoToken();
    if (
      !(await this.repositorio.rotarConReautenticacion(
        sesion.sesionId,
        sha256(token),
        ahora,
        contexto,
      ))
    ) {
      throw new ErrorApi(401, 'no_autenticado', 'Inicie sesión.');
    }
    await this.auditar(
      { actorId: admin.id, accion: 'admin.reautenticacion', entidadId: admin.id },
      contexto,
    );
    return {
      token,
      segundos: Math.floor((sesion.expiraAt.getTime() - ahora.getTime()) / 1000),
      vigenteHasta: new Date(ahora.getTime() + this.politica.reautenticacionMs),
    };
  }

  /**
   * Contraseña nueva. Exige reautenticación en la ruta, que se **gasta**, y además la
   * contraseña actual en la misma solicitud: con una cookie robada dentro de la ventana de
   * 5 min no se cambia sin conocerla (ASVS 2.1.6). La actual cuenta para el bloqueo. Cierra
   * las demás sesiones, también las pendientes: si alguien conocía la anterior, queda fuera.
   */
  async cambiarContrasena(sesion: SesionAdmin, actual: string, nueva: string, contexto: Contexto) {
    const admin = await this.adminDeSesion(sesion);
    const intento = await this.reservarSegundoPaso(admin, sesion, contexto);
    if (!(await verificarContrasena(admin.passwordHash, actual))) {
      await this.registrarFallo(admin, intento, 'cambio_contrasena', contexto, sesion);
      throw credencialesInvalidas();
    }
    await this.repositorio.limpiarIntentos(admin.id);
    if (nueva === actual) {
      throw new ErrorApi(400, 'contrasena_repetida', 'La contraseña nueva es igual a la actual.');
    }
    // Después de la contraseña actual: sin ella, nadie usa esto para consultar Pwned Passwords.
    await this.revisarContrasenaNueva(admin, nueva);
    const ahora = this.ahora();
    const cerradas = await this.repositorio.cambiarContrasena(
      admin.id,
      await hashContrasena(nueva),
      sesion.sesionId,
      ahora,
      this.reautenticadaDesde(ahora),
    );
    // La guardia vio la reautenticación, pero otra solicitud la gastó o cerró la sesión.
    if (cerradas === null) throw reautenticacionRequerida();
    await this.auditar(
      {
        actorId: admin.id,
        accion: 'admin.contrasena_cambiada',
        entidadId: admin.id,
        despues: { sesionesCerradas: cerradas },
      },
      contexto,
    );
  }

  /**
   * Palabras del contexto y Pwned Passwords (docs/03 §41). La llaman el cambio de contraseña y la
   * activación del TOTP, siempre con la contraseña ya comprobada (la actual o la de la consola).
   */
  private async revisarContrasenaNueva(admin: { email: string; nombre: string }, nueva: string) {
    if (quedaCortaSinContexto(nueva, palabrasDelContexto(admin.email, admin.nombre))) {
      throw new ErrorApi(
        400,
        'contrasena_adivinable',
        'La contraseña se apoya en palabras fáciles de adivinar (la empresa, la ciudad, su nombre ' +
          `o su correo). Sin ellas debe tener al menos ${MIN_CONTRASENA} caracteres.`,
      );
    }
    if (await this.filtradas.filtrada(nueva)) {
      throw new ErrorApi(
        400,
        'contrasena_filtrada',
        'Esta contraseña aparece en filtraciones de datos conocidas. Elija otra.',
      );
    }
  }

  /**
   * 10 códigos de recuperación nuevos (exige reautenticación en la ruta, que se **gasta**: una
   * sola reautenticación no da contraseña nueva y códigos nuevos). Los anteriores dejan de
   * servir. Se muestran una sola vez.
   */
  async regenerarCodigos(sesion: SesionAdmin, contexto: Contexto): Promise<string[]> {
    const admin = await this.adminDeSesion(sesion);
    if (!admin.totpActivadoAt) {
      throw new ErrorApi(409, 'totp_sin_enrolar', 'Primero configure la app autenticadora.');
    }
    const codigos = nuevosCodigosRecuperacion();
    const ahora = this.ahora();
    if (
      !(await this.repositorio.reemplazarCodigos(
        admin.id,
        codigos.map(hashCodigoRecuperacion),
        sesion.sesionId,
        ahora,
        this.reautenticadaDesde(ahora),
      ))
    ) {
      throw reautenticacionRequerida();
    }
    await this.auditar(
      { actorId: admin.id, accion: 'admin.codigos_regenerados', entidadId: admin.id },
      contexto,
    );
    return codigos;
  }

  async cerrarSesion(sesion: SesionAdmin, contexto: Contexto) {
    await this.repositorio.revocarSesion(sesion.sesionId, this.ahora());
    await this.auditar(
      { actorId: sesion.adminId, accion: 'admin.logout', entidadId: sesion.adminId },
      contexto,
    );
  }

  /**
   * Las sesiones abiertas de la persona, con la actual marcada (ASVS 7.5.2). Muestra la IP y el
   * navegador que ella misma usó: no son datos de otra persona.
   */
  async sesionesAbiertas(sesion: SesionAdmin) {
    const ahora = this.ahora();
    const abiertas = await this.repositorio.listarSesionesAbiertas(
      sesion.adminId,
      ahora,
      new Date(ahora.getTime() - this.politica.inactividadMs),
    );
    return abiertas.map((s) => ({
      id: s.id,
      inicio: s.createdAt.toISOString(),
      ultimoUso: s.lastSeenAt.toISOString(),
      vence: s.expiresAt.toISOString(),
      ip: s.ip,
      navegador: s.userAgent,
      segundoFactor: s.mfaVerificadaAt !== null,
      actual: s.id === sesion.sesionId,
    }));
  }

  /** Cierra otra sesión de la persona (con reautenticación, ASVS 7.5.2). La actual sale con «Salir». */
  async cerrarOtraSesion(sesion: SesionAdmin, id: string, contexto: Contexto) {
    if (id.toLowerCase() === sesion.sesionId.toLowerCase()) {
      throw new ErrorApi(400, 'sesion_actual', 'Para cerrar esta sesión use «Salir».');
    }
    if (!(await this.repositorio.revocarSesionDe(sesion.adminId, id, this.ahora()))) {
      throw new ErrorApi(404, 'no_encontrado', 'Esa sesión ya se cerró o no es suya.');
    }
    await this.auditar(
      {
        actorId: sesion.adminId,
        accion: 'admin.sesion_cerrada',
        entidadId: sesion.adminId,
        despues: { sesionCerrada: id },
      },
      contexto,
    );
  }

  /** Cierra todas las sesiones de la persona (p. ej. si cree que alguien más entró). */
  async cerrarTodas(sesion: SesionAdmin, contexto: Contexto) {
    const cerradas = await this.repositorio.revocarSesionesDe(sesion.adminId, this.ahora());
    await this.auditar(
      {
        actorId: sesion.adminId,
        accion: 'admin.logout_todas',
        entidadId: sesion.adminId,
        despues: { sesionesCerradas: cerradas },
      },
      contexto,
    );
  }

  // ─── Auxiliares ───

  private async adminDeSesion(sesion: SesionAdmin): Promise<AdminGuardado> {
    const admin = await this.repositorio.buscarPorId(sesion.adminId);
    if (!admin?.activo) throw new ErrorApi(401, 'no_autenticado', 'Inicie sesión.');
    return admin;
  }

  /** Sin TOTP activo solo se entra dentro del plazo que fijó la consola (24 h). */
  private puedeEntrarSinTotp(admin: AdminGuardado, ahora: Date): boolean {
    return admin.totpActivadoAt !== null || (admin.enrolarAntesDe ?? ahora) > ahora;
  }

  /** El TOTP debe estar activo (código o recuperación) o pendiente y en plazo (enrolar). */
  private async adminParaSegundoPaso(sesion: SesionAdmin, conTotp: boolean) {
    const admin = await this.adminDeSesion(sesion);
    if (conTotp && !admin.totpActivadoAt) {
      throw new ErrorApi(409, 'totp_sin_enrolar', 'Primero configure la app autenticadora.');
    }
    if (!conTotp && admin.totpActivadoAt) throw totpYaActivo();
    if (!this.puedeEntrarSinTotp(admin, this.ahora())) {
      throw new ErrorApi(401, 'no_autenticado', 'Inicie sesión.');
    }
    return admin;
  }

  /**
   * Un solo `admin.acceso_bloqueado` por cuenta y motivo cada 15 min: quien insiste contra una
   * cuenta bloqueada no llena la auditoría (los demás intentos quedan en el log del límite).
   * Nunca falla: un error aquí no reemplaza la respuesta (el 429 o el 401) por un 500.
   */
  private async avisarBloqueo(admin: AdminGuardado, motivo: string, contexto: Contexto) {
    try {
      await this.limites.consumir([
        { regla: REGLAS_LOGIN.avisoBloqueo, valor: `${admin.id}|${motivo}` },
      ]);
      await this.auditar(
        {
          actorId: admin.id,
          accion: 'admin.acceso_bloqueado',
          entidadId: admin.id,
          despues: { motivo },
        },
        contexto,
      );
    } catch (error) {
      if (error instanceof ErrorLimite) return;
      this.registro.error(
        `No se pudo auditar un acceso bloqueado (${error instanceof Error ? error.name : 'desconocido'})`,
      );
    }
  }

  /**
   * Reserva el intento. Si la cuenta está bloqueada, la sesión pendiente ya no sirve. Una
   * sesión completa (reautenticación) sigue abierta: otra sesión pendiente (con la contraseña)
   * puede bloquear la cuenta con códigos errados, y eso no debe expulsar a la dueña (revisión
   * de la 3.3). Solo los fallos de esa misma sesión la cierran (`registrarFallo`).
   */
  private async reservarSegundoPaso(admin: AdminGuardado, sesion: SesionAdmin, contexto: Contexto) {
    const ahora = this.ahora();
    const intento = await this.repositorio.reservarIntento(admin.id, ahora, this.politica.bloqueo);
    if (intento === null) {
      if (!sesion.mfa) await this.repositorio.revocarSesion(sesion.sesionId, ahora);
      await this.auditar(
        { actorId: admin.id, accion: 'admin.acceso_bloqueado', entidadId: admin.id },
        contexto,
      );
      // Con la sesión completa ya se sabe quién es: decirlo no da información a un atacante.
      if (sesion.mfa) {
        throw new ErrorApi(
          403,
          'cuenta_bloqueada',
          'La cuenta está bloqueada por intentos fallidos. Intente más tarde.',
        );
      }
      throw credencialesInvalidas();
    }
    return intento;
  }

  private async registrarFallo(
    admin: AdminGuardado,
    intento: number,
    motivo: string,
    contexto: Contexto,
    sesionUsada?: SesionAdmin,
  ) {
    const bloqueada = intento >= this.politica.bloqueo.umbral;
    if (bloqueada && sesionUsada) {
      await this.repositorio.revocarSesion(sesionUsada.sesionId, this.ahora());
    }
    await this.auditar(
      {
        actorId: admin.id,
        accion: 'admin.login_fallido',
        entidadId: admin.id,
        despues: { motivo, intento, bloqueada },
      },
      contexto,
    );
  }

  private async secretoTotp(adminId: string) {
    const guardado = await this.repositorio.leerTotp(adminId);
    if (!guardado?.secretoEnc) return null;
    if (guardado.version !== this.entorno.MASTER_KEY_VERSION) {
      // Rotación de la clave sin recifrar: es un error de operación, no del usuario (500).
      throw new Error('El secreto TOTP está cifrado con otra versión de MASTER_KEY');
    }
    const secreto = descifrar(this.entorno.MASTER_KEY, guardado.secretoEnc, contextoTotp(adminId));
    return { enc: guardado.secretoEnc, secreto };
  }

  /**
   * Ingreso completo: la sesión pendiente se revoca, el contador vuelve a cero y se emite otra
   * sesión (token nuevo: rotación al subir de privilegio) con 8 h de vigencia máxima.
   */
  private async entrar(
    admin: AdminGuardado,
    pendiente: SesionAdmin,
    contexto: Contexto,
    detalle: Record<string, string | number>,
  ): Promise<SesionEmitida & { nombre: string }> {
    const ahora = this.ahora();
    // Se canjea la sesión pendiente primero y de forma atómica: dos códigos válidos enviados
    // a la vez no abren dos sesiones.
    if (!(await this.repositorio.revocarSesion(pendiente.sesionId, ahora))) {
      throw new ErrorApi(401, 'no_autenticado', 'Inicie sesión.');
    }
    await this.repositorio.registrarEntrada(admin.id, ahora);
    const token = nuevoToken();
    await this.repositorio.crearSesion({
      adminId: admin.id,
      tokenHash: sha256(token),
      lastSeenAt: ahora,
      expiresAt: new Date(ahora.getTime() + this.politica.vigenciaMaximaMs),
      mfaVerificadaAt: ahora,
      ip: contexto.ip,
      userAgent: contexto.userAgent,
    });
    await this.auditar(
      {
        actorId: admin.id,
        accion: 'admin.login',
        entidadId: admin.id,
        // Quién pasó por Access: distingue a otra persona autorizada con la clave y el TOTP
        // de este admin (auditoría de la 8.2).
        despues: contexto.correoAccess
          ? { ...detalle, correoAccess: contexto.correoAccess }
          : detalle,
      },
      contexto,
    );
    return {
      token,
      segundos: this.politica.vigenciaMaximaMs / 1000,
      nombre: admin.nombre,
    };
  }
}

export function reautenticacionRequerida() {
  return new ErrorApi(
    403,
    'reautenticacion_requerida',
    'Confirme su contraseña y el código de la app autenticadora.',
  );
}

function totpYaActivo() {
  return new ErrorApi(409, 'totp_ya_activo', 'La app autenticadora ya está configurada.');
}
