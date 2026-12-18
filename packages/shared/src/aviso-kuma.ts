/**
 * Aviso a un monitor Push de Uptime Kuma (8.5, ADR-034), como el de los respaldos
 * (infra/vps/respaldos.sh): el trabajo dice «up» al terminar y «down» si falla. Si un día no
 * llega nada, Kuma avisa por su cuenta: así se nota también un proceso caído o un horario que no
 * corrió. Lo usan el worker (borrado de cada noche y envío de cotizaciones) y la API (chat con la
 * IA, ADR-049). Solo en Node: no va en el índice del paquete, que también usa la web.
 *
 * El aviso va a la IP fija de Caddy en la red interna `aviso-kuma` del compose (solo Caddy, el
 * worker y la API), sin pasar por Cloudflare ni resolver nombres: Caddy solo deja pasar GET
 * /api/push/<ficha> hacia Kuma, así nadie llega al resto de Kuma. La ficha (la parte final de la
 * URL de push) solo deja marcar ese monitor, como el DSN de Sentry: va en `.env` y nunca se
 * escribe en los logs.
 */

/** Lo que va después de `/api/push/` en la URL que da Kuma; igual que en respaldos.sh. */
const FICHA = /^[A-Za-z0-9_-]{8,128}$/;

/** Caddy en la red `aviso-kuma` del compose (infra/caddy/probar.sh revisa que coincidan). */
export const URL_AVISO_KUMA = 'http://172.30.11.10:8080';

/** Un aviso que tarda más no frena el trabajo: si no llega, Kuma avisa igual. */
const ESPERA_MS = 10_000;

/** Kuma guarda el mensaje del latido; corto y en una línea. */
const LARGO_MENSAJE = 200;

/** Kuma responde `{"ok":true}`: lo que pase de aquí no se lee. */
const MAXIMO_RESPUESTA = 4096;

/** El cuerpo de la respuesta hasta `MAXIMO_RESPUESTA` bytes, como JSON; `null` si no lo es. */
async function leerJson(respuesta: Response): Promise<unknown> {
  if (!respuesta.body) return null;
  const lector = respuesta.body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
  const partes: Uint8Array[] = [];
  let leidos = 0;
  try {
    for (;;) {
      const { done, value } = await lector.read();
      if (done) break;
      leidos += value.byteLength;
      if (leidos > MAXIMO_RESPUESTA) return null;
      partes.push(value);
    }
  } finally {
    await lector.cancel().catch(() => undefined);
  }
  try {
    return JSON.parse(Buffer.concat(partes).toString('utf8')) as unknown;
  } catch {
    return null;
  }
}

/**
 * La ficha de lo que pegó quien administra: la URL de push completa (con o sin `?status=…`) o
 * solo la ficha. `null` si no es válida.
 */
export function fichaDePush(valor: string): string | null {
  const texto = valor.trim();
  const ficha = /\/api\/push\/([^/?#]+)/.exec(texto)?.[1] ?? texto;
  return FICHA.test(ficha) ? ficha : null;
}

export type EstadoKuma = 'up' | 'down';

/** Avisa a Kuma. Nunca lanza: devuelve si Kuma lo recibió. */
export type AvisarKuma = (estado: EstadoKuma, mensaje: string) => Promise<boolean>;

/** Sin ficha no hay monitor: no hace nada. */
export const sinAvisoKuma: AvisarKuma = () => Promise.resolve(false);

export function crearAvisoKuma(opciones: {
  ficha: string | undefined;
  base?: string | undefined;
  log: (texto: string) => void;
  /** Para las pruebas. */
  pedir?: typeof fetch;
}): AvisarKuma {
  const { ficha, log } = opciones;
  if (!ficha) return sinAvisoKuma;
  const base = (opciones.base ?? URL_AVISO_KUMA).replace(/\/+$/, '');
  const pedir = opciones.pedir ?? fetch;
  return async (estado, mensaje) => {
    const parametros = new URLSearchParams({
      status: estado,
      msg: mensaje.replace(/[\r\n]+/g, ' ').slice(0, LARGO_MENSAJE),
      ping: '',
    });
    try {
      const url = `${base}/api/push/${encodeURIComponent(ficha)}?${parametros.toString()}`;
      const respuesta = await pedir(url, {
        // Una redirección no es Kuma: no se sigue (docs/03 §41).
        redirect: 'error',
        signal: AbortSignal.timeout(ESPERA_MS),
      });
      const cuerpo = await leerJson(respuesta);
      if (respuesta.ok && (cuerpo as { ok?: unknown } | null)?.ok === true) return true;
      // Sin la URL ni el mensaje de Kuma: la URL lleva la ficha.
      log(`[kuma] no recibió el aviso (HTTP ${respuesta.status}).`);
      return false;
    } catch (error) {
      log(`[kuma] no se pudo avisar: ${error instanceof Error ? error.name : typeof error}.`);
      return false;
    }
  };
}
