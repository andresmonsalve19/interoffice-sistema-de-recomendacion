/**
 * Acceso a datos de la autenticación del admin. Las operaciones que deciden la seguridad
 * (reservar un intento, usar un paso TOTP, consumir un código) son atómicas en la BD: dos
 * solicitudes simultáneas no pueden usar el mismo código ni saltarse el bloqueo.
 */
export const REPOSITORIO_AUTH = Symbol('REPOSITORIO_AUTH');

/** Bloqueo progresivo (docs/03 §2): 5 fallos → 15 min; luego se duplica, hasta 24 h. */
export const UMBRAL_BLOQUEO = 5;
export const MINUTOS_BLOQUEO = 15;
export const MAX_MINUTOS_BLOQUEO = 24 * 60;
/** Fallos más viejos que esto se olvidan: el contador vuelve a empezar (auditoría de la 3.2). */
export const HORAS_OLVIDO_INTENTOS = 24;
/** Plazo para el primer ingreso (enrolar el TOTP) tras crear o restablecer la cuenta. */
export const HORAS_PARA_ENROLAR = 24;

/** Cuántos fallos bloquean y cuánto dura el primer bloqueo (Configuración, ADR-042). */
export interface ReglaBloqueo {
  umbral: number;
  minutos: number;
}

export const REGLA_BLOQUEO_ORIGINAL: ReglaBloqueo = {
  umbral: UMBRAL_BLOQUEO,
  minutos: MINUTOS_BLOQUEO,
};

/** Minutos de bloqueo que deja el intento fallido número `n` (0 si aún no bloquea). */
export function minutosDeBloqueo(n: number, regla: ReglaBloqueo = REGLA_BLOQUEO_ORIGINAL): number {
  if (n < regla.umbral) return 0;
  const exponente = Math.min(n - regla.umbral, 7);
  return Math.min(regla.minutos * 2 ** exponente, MAX_MINUTOS_BLOQUEO);
}

export interface AdminGuardado {
  id: string;
  email: string;
  nombre: string;
  activo: boolean;
  passwordHash: string;
  totpActivadoAt: Date | null;
  /** Sin TOTP activo, el ingreso solo se permite hasta esta fecha (null: nunca). */
  enrolarAntesDe: Date | null;
  /** Bloqueo progresivo por códigos o contraseñas errados con una sesión (no por el login). */
  lockedUntil: Date | null;
}

export interface SesionGuardada {
  id: string;
  adminId: string;
  lastSeenAt: Date;
  expiresAt: Date;
  mfaVerificadaAt: Date | null;
  reauthAt: Date | null;
  revokedAt: Date | null;
  admin: { activo: boolean; nombre: string; email: string };
}

export interface TotpGuardado {
  secretoEnc: Uint8Array | null;
  version: number | null;
  activadoAt: Date | null;
}

export interface NuevaSesion {
  adminId: string;
  tokenHash: string;
  lastSeenAt: Date;
  expiresAt: Date;
  mfaVerificadaAt: Date | null;
  ip: string;
  userAgent: string;
}

/** Una sesión abierta de la persona, para «Mi cuenta» (ASVS 7.5.2). */
export interface SesionAbierta {
  id: string;
  /** Cuándo entró: la reautenticación cambia el token, no esta fecha. */
  createdAt: Date;
  /** `null` si es una sesión pendiente: alguien escribió la contraseña y no el código. */
  mfaVerificadaAt: Date | null;
  lastSeenAt: Date;
  expiresAt: Date;
  ip: string;
  userAgent: string;
}

/** Fila de auditoría: solo campos no sensibles (ni correos, ni códigos, ni hashes). */
export interface EventoAuditoria {
  actorId: string | null;
  accion: string;
  entidadId: string | null;
  despues?: Record<string, string | number | boolean>;
  ip: string;
}

export interface RepositorioAuthAdmin {
  buscarPorCorreo(correo: string): Promise<AdminGuardado | null>;
  buscarPorId(id: string): Promise<AdminGuardado | null>;
  /**
   * Cuenta un intento ANTES de verificarlo y, si llega al umbral, deja la cuenta bloqueada en
   * la misma actualización. Devuelve el número del intento o `null` si la cuenta está
   * bloqueada. Así, una ráfaga simultánea no consigue más de 5 verificaciones. Si el último
   * intento fue hace más de 24 h, el contador arranca de cero.
   */
  reservarIntento(adminId: string, ahora: Date, regla?: ReglaBloqueo): Promise<number | null>;
  /** El intento reservado resultó correcto, pero aún falta un paso: se descuenta. */
  devolverIntento(adminId: string): Promise<void>;
  /** Entrada completa: contador a cero, sin bloqueo y con la fecha del último ingreso. */
  registrarEntrada(adminId: string, ahora: Date): Promise<void>;
  /** Reautenticación correcta: contador a cero y sin bloqueo. */
  limpiarIntentos(adminId: string): Promise<void>;

  crearSesion(sesion: NuevaSesion): Promise<void>;
  buscarSesion(tokenHash: string): Promise<SesionGuardada | null>;
  tocarSesion(id: string, ahora: Date): Promise<void>;
  /** `false` si ya estaba revocada: así una sesión pendiente solo se canjea una vez. */
  revocarSesion(id: string, ahora: Date): Promise<boolean>;
  revocarSesionesDe(adminId: string, ahora: Date): Promise<number>;
  /**
   * Las sesiones de la persona que siguen vivas, también las pendientes (sin el segundo factor:
   * así se ve un login con la contraseña que no fue suyo): sin revocar, sin vencer y usadas en
   * los últimos `inactivaDesde`. Las más recientes primero, hasta 50.
   */
  listarSesionesAbiertas(
    adminId: string,
    ahora: Date,
    inactivaDesde: Date,
  ): Promise<SesionAbierta[]>;
  /** Revoca una sesión solo si es de la persona; `false` si no existe, no es suya o ya se cerró. */
  revocarSesionDe(adminId: string, id: string, ahora: Date): Promise<boolean>;
  /** Revoca las sesiones pendientes (sin segundo factor) de la persona. */
  revocarPendientesDe(adminId: string, ahora: Date): Promise<number>;
  /**
   * Reautenticación correcta: revoca la sesión (si sigue viva y sin vencer) y crea otra con un
   * token nuevo, el mismo vencimiento absoluto y `reauthAt = ahora`, en una sola sentencia. La
   * copia robada de la cookie anterior deja de servir (auditoría de la 3.3). `false` si la
   * sesión ya no estaba viva.
   */
  rotarConReautenticacion(
    sesionId: string,
    nuevoTokenHash: string,
    ahora: Date,
    contexto: { ip: string; userAgent: string },
  ): Promise<boolean>;
  /**
   * Cambia el hash de la contraseña y revoca todas las demás sesiones, en una sola sentencia y
   * solo si la cuenta está activa y `sesion` sigue viva con una reautenticación posterior a
   * `reautenticadaDesde`, que se gasta (`reauthAt = null`). Devuelve cuántas sesiones cerró o
   * `null` si no se cumplió alguna condición (y entonces no cambia nada).
   */
  cambiarContrasena(
    adminId: string,
    passwordHash: string,
    sesion: string,
    ahora: Date,
    reautenticadaDesde: Date,
  ): Promise<number | null>;

  leerTotp(adminId: string): Promise<TotpGuardado | null>;
  /** Guarda un secreto nuevo solo si el TOTP no está activo. */
  guardarTotpPendiente(adminId: string, secretoEnc: Buffer, version: number): Promise<boolean>;
  /**
   * Activa el TOTP solo si sigue pendiente con ESE secreto (si otra solicitud lo cambió en el
   * medio, no se activa uno que la persona no tiene), guarda los códigos de recuperación y cambia
   * la contraseña de la consola por la que eligió la persona (ASVS 6.4.1).
   */
  activarTotp(
    adminId: string,
    secretoEnc: Uint8Array,
    paso: number,
    hashesCodigos: string[],
    passwordHash: string,
    ahora: Date,
  ): Promise<boolean>;
  /** Marca el paso como usado si es posterior al último: `false` si el código ya se usó. */
  usarPasoTotp(adminId: string, paso: number): Promise<boolean>;
  /** Quita el código si existe; devuelve cuántos quedan o `null` si no existía. */
  consumirCodigo(adminId: string, hash: string, ahora: Date): Promise<number | null>;
  /**
   * Reemplaza todos los códigos si el TOTP está activo y `sesion` sigue viva con una
   * reautenticación posterior a `reautenticadaDesde`, que se gasta; todo en una sentencia.
   * `false` si no se cumplió alguna condición.
   */
  reemplazarCodigos(
    adminId: string,
    hashes: string[],
    sesion: string,
    ahora: Date,
    reautenticadaDesde: Date,
  ): Promise<boolean>;

  auditar(evento: EventoAuditoria): Promise<void>;
}
