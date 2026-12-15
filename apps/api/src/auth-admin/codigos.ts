import { createHash, randomBytes } from 'node:crypto';
import { base32 } from './totp.js';

/**
 * Secretos de alta entropía del admin: el token de la sesión y los códigos de recuperación.
 * Como no se pueden adivinar, basta SHA-256 para guardarlos (un volcado de la BD no permite
 * usarlos); los de baja entropía (OTP, IP) usan HMAC con pepper (ADR-003).
 */

export const CANTIDAD_CODIGOS = 10;

/** Token de la cookie de sesión: 256 bits en base64url. */
export function nuevoToken(): string {
  return randomBytes(32).toString('base64url');
}

export function sha256(texto: string): string {
  return createHash('sha256').update(texto, 'utf8').digest('hex');
}

/**
 * Código de recuperación de 120 bits (24 caracteres de base32), en grupos de cuatro para leerlo
 * y copiarlo sin errores: `ABCD-EFGH-IJKL-MNOP-QRST-UVWX`. Base32 no usa 0, 1, 8 ni 9 (no se
 * confunden con O, I, B o g). Con 112 bits o más basta un hash simple para guardarlo (ASVS 5.0
 * 6.5.2); por debajo haría falta un hash de contraseñas con sal.
 */
export const CARACTERES_CODIGO = 24;

export function nuevosCodigosRecuperacion(): string[] {
  return Array.from({ length: CANTIDAD_CODIGOS }, () =>
    (base32(randomBytes((CARACTERES_CODIGO * 5) / 8)).match(/.{4}/g) ?? []).join('-'),
  );
}

/** Quita guiones y espacios y pasa a mayúsculas; `null` si no tiene la forma de un código. */
export function normalizarCodigoRecuperacion(codigo: string): string | null {
  const limpio = codigo.replace(/[\s-]/g, '').toUpperCase();
  return limpio.length === CARACTERES_CODIGO && /^[A-Z2-7]+$/.test(limpio) ? limpio : null;
}

/** Hash que se guarda (sobre la forma normalizada). */
export function hashCodigoRecuperacion(codigo: string): string {
  return sha256(codigo.replace(/-/g, ''));
}
