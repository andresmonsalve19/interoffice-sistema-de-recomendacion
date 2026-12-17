/** Respuestas de `/admin-api/auth` y `/admin-api/cuenta` (docs/03 §11–12). */

export interface RespuestaLogin {
  siguientePaso: 'totp' | 'enrolar_totp';
  csrf: string;
}

export interface RespuestaSegundoPaso {
  nombre: string;
  csrf: string;
}

export interface RespuestaRecuperacion extends RespuestaSegundoPaso {
  codigosRestantes: number;
}

export interface RespuestaEnrolar {
  /** Secreto en base32, para escribirlo a mano si la cámara no lee el QR. */
  secreto: string;
  uri: string;
}

export interface RespuestaActivar extends RespuestaSegundoPaso {
  codigosRecuperacion: string[];
}

export interface RespuestaSesion {
  nombre: string;
  correo: string;
  csrf: string;
  /** ISO 8601; `null` si no hay reautenticación vigente. */
  reautenticacionHasta: string | null;
  /** ISO 8601: cuándo vence la sesión por el tope de 8 h, aunque se use. */
  venceAt: string;
  /** Minutos sin uso que cierran la sesión, en ms (Configuración; 30 min como máximo). */
  inactividadMs?: number;
}

export interface RespuestaReautenticar {
  csrf: string;
  reautenticacionHasta: string;
}

/** «Mi cuenta» (GET cuenta). Fechas en ISO 8601. */
export interface MiCuenta {
  nombre: string;
  correo: string;
  ultimoIngreso: string | null;
  creada: string;
  /** Cuándo se configuró la app autenticadora de hoy. */
  appConfigurada: string | null;
  codigosRestantes: number;
  /** Correo nuevo que espera el código que se le envió, o `null`. */
  correoPendiente: string | null;
}

/** Paso 1 del cambio de app (POST cuenta/app/nueva y nueva-sin-app). */
export interface AppNueva {
  secreto: string;
  uri: string;
  vence: string;
  codigosRestantes?: number;
}

/** Largo máximo del nombre de una cuenta del panel (`api/auth-admin/cuenta.controller.ts`). */
export const MAX_NOMBRE_ADMIN = 120;

export interface RespuestaCodigos {
  codigosRecuperacion: string[];
}

/** Una sesión abierta de la persona (GET cuenta/sesiones). Fechas en ISO 8601. */
export interface SesionAbierta {
  id: string;
  inicio: string;
  ultimoUso: string;
  vence: string;
  ip: string;
  navegador: string;
  /** `false` si alguien escribió la contraseña y no el código (sesión pendiente). */
  segundoFactor: boolean;
  /** La de esta pestaña: se cierra con «Salir», no desde la lista. */
  actual: boolean;
}

/** Mismos límites que la API (`api/auth-admin/contrasenas.ts`). */
export const MIN_CONTRASENA = 12;
export const MAX_CONTRASENA = 256;

/** El código TOTP: 6 dígitos. Quita espacios por si se pega «123 456». */
export function normalizarTotp(texto: string): string {
  return texto.replace(/\s/g, '');
}

export function esTotpValido(texto: string): boolean {
  return /^\d{6}$/.test(normalizarTotp(texto));
}

/** Código de recuperación: 24 caracteres de base32, con o sin guiones (codigos.ts de la API). */
export function esCodigoRecuperacionValido(texto: string): boolean {
  return /^[A-Z2-7]{24}$/.test(texto.replace(/[\s-]/g, '').toUpperCase());
}

/** Largo en caracteres visibles, como lo cuenta la API (`[...texto].length`). */
export function largoContrasena(texto: string): number {
  return [...texto].length;
}
