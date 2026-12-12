import { randomInt } from 'node:crypto';
import { setTimeout as esperar } from 'node:timers/promises';

/**
 * Corre la operación y no responde antes de `minimoMs`, con o sin error (docs/03 §2): que la
 * demora no delate si el documento o el correo existen. Con algo de azar, para que el mínimo
 * no se distinga de una consulta lenta. Con 0 (las pruebas), no espera.
 */
export async function conTiempoMinimo<T>(minimoMs: number, operacion: () => Promise<T>) {
  const inicio = performance.now();
  try {
    return await operacion();
  } finally {
    if (minimoMs > 0) {
      const objetivo = minimoMs + randomInt(0, Math.ceil(minimoMs / 4));
      const resta = objetivo - (performance.now() - inicio);
      if (resta > 0) await esperar(resta);
    }
  }
}
