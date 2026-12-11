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
 * Código de recuperación de 80 bits (16 caracteres de base32), en grupos de cuatro para leerlo
 * y copiarlo sin errores: `ABCD-EFGH-IJKL-MNOP`. Base32 no usa 0, 1, 8 ni 9 (no se confunden
 * con O, I, B o g).
 */
export function nuevosCodigosRecuperacion(): string[] {
  return Array.from({ length: CANTIDAD_CODIGOS }, () =>
    (base32(randomBytes(10)).match(/.{4}/g) ?? []).join('-'),
  );
}

/** Quita guiones y espacios y pasa a mayúsculas; `null` si no tiene la forma de un código. */
export function normalizarCodigoRecuperacion(codigo: string): string | null {
  const limpio = codigo.replace(/[\s-]/g, '').toUpperCase();
  return /^[A-Z2-7]{16}$/.test(limpio) ? limpio : null;
}

/** Hash que se guarda (sobre la forma normalizada). */
export function hashCodigoRecuperacion(codigo: string): string {
  return sha256(codigo.replace(/-/g, ''));
}
