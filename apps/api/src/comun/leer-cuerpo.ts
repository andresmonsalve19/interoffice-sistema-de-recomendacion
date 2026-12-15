import type { Readable } from 'node:stream';
import { ErrorApi } from './error-api.js';

/** El cliente cortó la conexión antes de mandar el cuerpo completo. */
export const solicitudIncompleta = () =>
  new ErrorApi(400, 'solicitud_invalida', 'No pudimos procesar la solicitud.');

/**
 * Lee la respuesta de un `fetch` como texto sin pasar de `tope` bytes: si `Content-Length` ya lo
 * pasa, no lee nada; si no, corta la descarga en cuanto lo supera, con el error de `alPasar()`.
 */
export async function leerRespuestaConTope(
  respuesta: Response,
  tope: number,
  alPasar: () => Error,
): Promise<string> {
  if (Number(respuesta.headers.get('content-length') ?? 0) > tope) {
    await respuesta.body?.cancel();
    throw alPasar();
  }
  if (!respuesta.body) return '';
  const lector: ReadableStreamDefaultReader<Uint8Array> = respuesta.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.byteLength;
    if (total > tope) {
      await lector.cancel();
      throw alPasar();
    }
    partes.push(value);
  }
  return Buffer.concat(partes).toString('utf8');
}

/**
 * Lee el cuerpo hasta `tope` bytes; si pasa, corta con `alPasar()` sin seguir leyendo. La
 * promesa termina siempre: si el flujo ya estaba destruido (el cliente cortó mientras se
 * revisaba la sesión) o se cierra antes del final, rechaza. Sin eso, quien la espera (el
 * cupo de lecturas de imagen) quedaría ocupado para siempre (auditoría de la 3.4).
 */
export function leerCuerpo(flujo: Readable, tope: number, alPasar: () => Error): Promise<Buffer> {
  return new Promise((resolver, rechazar) => {
    if (flujo.destroyed || flujo.readableAborted) {
      rechazar(solicitudIncompleta());
      return;
    }
    const partes: Buffer[] = [];
    let total = 0;
    let terminado = false;
    flujo.on('data', (parte: Buffer) => {
      total += parte.length;
      if (total > tope) {
        flujo.removeAllListeners('data');
        flujo.pause();
        terminado = true;
        rechazar(alPasar());
        return;
      }
      partes.push(parte);
    });
    flujo.on('end', () => {
      terminado = true;
      resolver(Buffer.concat(partes, total));
    });
    // En una solicitud HTTP, el único error del flujo es que el cliente la abortó.
    flujo.on('error', () => {
      terminado = true;
      rechazar(solicitudIncompleta());
    });
    flujo.on('close', () => {
      if (!terminado) rechazar(solicitudIncompleta());
    });
  });
}
