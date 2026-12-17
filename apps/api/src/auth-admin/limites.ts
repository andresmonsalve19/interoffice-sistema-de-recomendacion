import type { Entrada, Regla } from '../identificacion/limitador.js';

const MINUTO = 60_000;

/**
 * Límites del login del admin (docs/03 §11). Los fallos de contraseña cuentan por cuenta y
 * conexión, con un tope diario por cuenta más alto: quien conoce el correo de un admin ya no
 * lo bloquea con 5 intentos desde su conexión. El tope diario sí lo puede llenar (unas 2 h desde
 * una conexión) y sostener; la consola lo levanta (`admin desbloquear`). Los valores son
 * provisionales (context/12 B34).
 */
export const REGLAS_LOGIN = {
  /** Todo intento de login desde una conexión (IPv6 agrupada por /64). */
  ip: {
    nombre: 'admin-login-ip',
    max: 20,
    ventanaMs: 15 * MINUTO,
    mensaje: 'Demasiados intentos desde esta conexión. Espere unos minutos.',
  },
  /** Contraseñas equivocadas con un correo desde una conexión. */
  falloCuentaIp: {
    nombre: 'admin-fallo-cuenta-ip',
    max: 5,
    ventanaMs: 15 * MINUTO,
    mensaje: 'Demasiados intentos con esta cuenta. Espere unos minutos.',
  },
  /** Contraseñas equivocadas con un correo desde cualquier conexión, en un día. */
  falloCuenta: {
    nombre: 'admin-fallo-cuenta',
    max: 50,
    ventanaMs: 24 * 60 * MINUTO,
    mensaje: 'Demasiados intentos con esta cuenta. Intente más tarde.',
  },
  /** Contraseñas nuevas revisadas al activar el TOTP, por cuenta (dos Argon2 y Pwned Passwords). */
  contrasenaNueva: {
    nombre: 'admin-contrasena-nueva',
    max: 10,
    ventanaMs: 15 * MINUTO,
    mensaje: 'Demasiados intentos. Espere unos minutos.',
  },
  /** Códigos enviados al correo nuevo de una cuenta (Mi cuenta, etapa 7): cada uno es un correo. */
  codigoCorreo: {
    nombre: 'admin-codigo-correo',
    max: 5,
    ventanaMs: 60 * MINUTO,
    mensaje: 'Ya se enviaron varios códigos. Espere un rato antes de pedir otro.',
  },
  /** Un solo `admin.acceso_bloqueado` en la auditoría por cuenta y motivo en esta ventana. */
  avisoBloqueo: {
    nombre: 'admin-aviso-bloqueo',
    max: 1,
    ventanaMs: 15 * MINUTO,
    mensaje: 'Aviso de bloqueo ya registrado.',
    silenciosa: true,
  },
} as const satisfies Record<string, Regla>;

/** El limitador de PostgreSQL (`Limitador`) en la app; uno en memoria en las pruebas HTTP. */
export interface LimitesLogin {
  /** Cuenta un intento en cada regla, o ninguno (429 si alguna está llena). */
  consumir(entradas: readonly Entrada[]): Promise<string[]>;
  /** Devuelve intentos ya contados. */
  liberar(ids: readonly string[]): Promise<void>;
}

/** `LimitesLogin`. */
export const LIMITES_LOGIN = Symbol('LIMITES_LOGIN');

/** `VerificadorTurnstile` del login: Cloudflare en la app; uno falso en las pruebas. */
export const TURNSTILE_LOGIN = Symbol('TURNSTILE_LOGIN');

/** Tiempo mínimo de la respuesta del login, en ms (0 en las pruebas). */
export const TIEMPO_MINIMO_LOGIN = Symbol('TIEMPO_MINIMO_LOGIN');
