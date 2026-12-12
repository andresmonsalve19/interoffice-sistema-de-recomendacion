import { randomUUID } from 'node:crypto';
import { ErrorApi } from '../comun/error-api.js';
import type { Entrada } from '../identificacion/limitador.js';
import type { LimitesLogin } from './limites.js';

/**
 * Como `Limitador` (ventana deslizante, todo o nada, 429 con el mensaje de la regla), en
 * memoria y con el reloj de la prueba. El de PostgreSQL se prueba en la identificación.
 */
export class LimitesMemoria implements LimitesLogin {
  /** Intentos anotados: id → clave y momento. */
  readonly anotados = new Map<string, { clave: string; en: number }>();

  constructor(private readonly reloj: () => number) {}

  consumir(entradas: readonly Entrada[]): Promise<string[]> {
    const ahora = this.reloj();
    for (const { regla, valor } of entradas) {
      const clave = `${regla.nombre}:${valor}`;
      const usados = [...this.anotados.values()].filter(
        (a) => a.clave === clave && a.en > ahora - regla.ventanaMs,
      ).length;
      if (usados >= regla.max) {
        return Promise.reject(new ErrorApi(429, 'demasiados_intentos', regla.mensaje));
      }
    }
    const ids: string[] = [];
    for (const { regla, valor, soloRevisar } of entradas) {
      if (soloRevisar) continue;
      const id = randomUUID();
      this.anotados.set(id, { clave: `${regla.nombre}:${valor}`, en: ahora });
      ids.push(id);
    }
    return Promise.resolve(ids);
  }

  liberar(ids: readonly string[]): Promise<void> {
    for (const id of ids) this.anotados.delete(id);
    return Promise.resolve();
  }

  /** Cuántos intentos cuentan hoy en la regla (para las pruebas). */
  usados(nombreRegla: string): number {
    return [...this.anotados.values()].filter((a) => a.clave.startsWith(`${nombreRegla}:`)).length;
  }
}
