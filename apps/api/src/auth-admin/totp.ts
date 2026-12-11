import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * TOTP (RFC 6238) con los parámetros que aceptan todas las apps autenticadoras: HMAC-SHA1,
 * 6 dígitos y pasos de 30 s. Se implementa aquí (unas líneas, probadas con los vectores de los
 * RFC) para no sumar una dependencia a la autenticación del admin.
 */
export const PERIODO_S = 30;
export const DIGITOS = 6;
/** Pasos aceptados antes y después del actual: tolera ±30 s de desfase del reloj del celular. */
export const VENTANA = 1;
/** 160 bits, lo que recomienda el RFC 4226 para HMAC-SHA1. */
const BYTES_SECRETO = 20;

const ALFABETO_BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** Base32 del RFC 4648, sin relleno (las apps autenticadoras no lo necesitan). */
export function base32(bytes: Uint8Array): string {
  let bits = 0;
  let valor = 0;
  let salida = '';
  for (const byte of bytes) {
    valor = (valor << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      salida += ALFABETO_BASE32[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) salida += ALFABETO_BASE32[(valor << (5 - bits)) & 31];
  return salida;
}

export function nuevoSecretoTotp(): Buffer {
  return randomBytes(BYTES_SECRETO);
}

/** HOTP (RFC 4226): código de `digitos` cifras para un contador. */
export function hotp(secreto: Uint8Array, contador: number, digitos = DIGITOS): string {
  const mensaje = Buffer.alloc(8);
  mensaje.writeBigUInt64BE(BigInt(contador));
  const hmac = createHmac('sha1', secreto).update(mensaje).digest();
  const desplazamiento = hmac[hmac.length - 1]! & 0x0f;
  const binario = hmac.readUInt32BE(desplazamiento) & 0x7fffffff;
  return String(binario % 10 ** digitos).padStart(digitos, '0');
}

/** Paso de 30 s que corresponde a un instante (ms). */
export function pasoTotp(ahoraMs: number): number {
  return Math.floor(ahoraMs / 1000 / PERIODO_S);
}

export function totp(secreto: Uint8Array, ahoraMs: number, digitos = DIGITOS): string {
  return hotp(secreto, pasoTotp(ahoraMs), digitos);
}

/**
 * Devuelve el paso en que el código es válido (dentro de la ventana) o `null`. El paso sirve
 * para rechazar que el mismo código se use dos veces (RFC 6238 §5.2): quien llama lo guarda y
 * solo acepta pasos posteriores.
 */
export function verificarTotp(secreto: Uint8Array, codigo: string, ahoraMs: number): number | null {
  if (!/^\d{6}$/.test(codigo)) return null;
  const recibido = Buffer.from(codigo);
  const actual = pasoTotp(ahoraMs);
  let encontrado: number | null = null;
  // Se recorre toda la ventana sin cortar: el tiempo no depende de en qué paso coincide.
  for (let paso = actual - VENTANA; paso <= actual + VENTANA; paso++) {
    if (timingSafeEqual(Buffer.from(hotp(secreto, paso)), recibido)) encontrado ??= paso;
  }
  return encontrado;
}

/** URI que la app autenticadora lee desde el código QR (formato de Google Authenticator). */
export function uriOtpauth(secreto: Uint8Array, emisor: string, cuenta: string): string {
  const etiqueta = `${encodeURIComponent(emisor)}:${encodeURIComponent(cuenta)}`;
  const parametros = new URLSearchParams({
    secret: base32(secreto),
    issuer: emisor,
    algorithm: 'SHA1',
    digits: String(DIGITOS),
    period: String(PERIODO_S),
  });
  return `otpauth://totp/${etiqueta}?${parametros.toString()}`;
}
