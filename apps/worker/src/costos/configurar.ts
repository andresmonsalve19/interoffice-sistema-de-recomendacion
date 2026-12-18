/**
 * Arma los lectores del gasto real de la IA (ADR-046) con los secretos del entorno. Uno mal
 * configurado se omite con un aviso en el log (sin la clave ni su contenido): los demás siguen.
 */
import type { EntornoCorreo } from '../entorno.js';
import type { LectoresCostos } from './costos-proveedores.js';
import {
  leerCuentaServicio,
  lectorAnthropic,
  lectorGoogle,
  lectorOpenAI,
  TABLA_FACTURACION,
} from './lectores.js';

type Claves = Pick<
  EntornoCorreo,
  'OPENAI_COSTOS_KEY' | 'ANTHROPIC_COSTOS_KEY' | 'GOOGLE_COSTOS_CUENTA' | 'GOOGLE_COSTOS_TABLA'
>;

export function lectoresDeCostos(
  entorno: Claves,
  avisar: (texto: string) => void,
  pedir: typeof fetch = fetch,
): LectoresCostos {
  const lectores: LectoresCostos = {};
  if (entorno.OPENAI_COSTOS_KEY) lectores.OPENAI = lectorOpenAI(entorno.OPENAI_COSTOS_KEY, pedir);
  if (entorno.ANTHROPIC_COSTOS_KEY) {
    lectores.ANTHROPIC = lectorAnthropic(entorno.ANTHROPIC_COSTOS_KEY, pedir);
  }
  if (entorno.GOOGLE_COSTOS_CUENTA) {
    const tabla = entorno.GOOGLE_COSTOS_TABLA ?? '';
    if (!TABLA_FACTURACION.test(tabla)) {
      avisar(
        '[costos] GOOGLE_COSTOS_TABLA falta o no tiene el formato esperado: no se lee Google.',
      );
    } else {
      try {
        const cuenta = leerCuentaServicio(
          Buffer.from(entorno.GOOGLE_COSTOS_CUENTA, 'base64').toString('utf8'),
        );
        lectores.GOOGLE = lectorGoogle(cuenta, tabla, pedir);
      } catch {
        avisar('[costos] la cuenta de servicio de Google no es válida: no se lee Google.');
      }
    }
  }
  return lectores;
}
