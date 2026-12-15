import { randomBytes } from 'node:crypto';

/**
 * Un UUID v7 (RFC 9562): los primeros 48 bits son los milisegundos de la hora y el resto es
 * aleatorio. Para crear en el servidor un id que el esquema genera con `uuid(7)`, cuando hace
 * falta conocerlo antes de guardar la fila (el id del mensaje del asesor, que la web recibe al
 * empezar la respuesta). PostgreSQL 16 no tiene `uuidv7()`.
 */
export function uuid7(ahora: number = Date.now()): string {
  const bytes = randomBytes(16);
  let ms = BigInt(ahora);
  for (let i = 5; i >= 0; i--) {
    bytes[i] = Number(ms & 0xffn);
    ms >>= 8n;
  }
  bytes[6] = 0x70 | ((bytes[6] ?? 0) & 0x0f);
  bytes[8] = 0x80 | ((bytes[8] ?? 0) & 0x3f);
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
