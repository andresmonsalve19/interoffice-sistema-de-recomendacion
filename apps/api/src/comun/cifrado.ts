import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM con la MASTER_KEY (docs/03 §2). Formato: nonce (12) + etiqueta (16) + texto.
 *
 * El contexto (`tabla:columna:id`) va como datos asociados (AAD, ADR-003): copiar el valor
 * cifrado de una fila a otra, o de una columna a otra, hace fallar el descifrado.
 */
const LARGO_NONCE = 12;
const LARGO_ETIQUETA = 16;

export function cifrar(clave: Buffer, texto: Buffer, contexto: string): Buffer {
  const nonce = randomBytes(LARGO_NONCE);
  const cifrador = createCipheriv('aes-256-gcm', clave, nonce, { authTagLength: LARGO_ETIQUETA });
  cifrador.setAAD(Buffer.from(contexto, 'utf8'));
  const cifrado = Buffer.concat([cifrador.update(texto), cifrador.final()]);
  return Buffer.concat([nonce, cifrador.getAuthTag(), cifrado]);
}

/** Lanza si la clave, el contexto o el dato no coinciden (el mensaje no lleva el dato). */
export function descifrar(clave: Buffer, dato: Uint8Array, contexto: string): Buffer {
  const bytes = Buffer.from(dato);
  if (bytes.length <= LARGO_NONCE + LARGO_ETIQUETA) throw new Error('Dato cifrado inválido');
  const nonce = bytes.subarray(0, LARGO_NONCE);
  const etiqueta = bytes.subarray(LARGO_NONCE, LARGO_NONCE + LARGO_ETIQUETA);
  const descifrador = createDecipheriv('aes-256-gcm', clave, nonce, {
    authTagLength: LARGO_ETIQUETA,
  });
  descifrador.setAAD(Buffer.from(contexto, 'utf8'));
  descifrador.setAuthTag(etiqueta);
  return Buffer.concat([
    descifrador.update(bytes.subarray(LARGO_NONCE + LARGO_ETIQUETA)),
    descifrador.final(),
  ]);
}
