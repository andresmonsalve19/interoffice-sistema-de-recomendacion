/**
 * Aviso a un monitor Push de Uptime Kuma (8.5, ADR-034), como el de los respaldos
 * (infra/vps/respaldos.sh): el trabajo dice «up» al terminar y «down» si falla. Si un día no
 * llega nada, Kuma avisa por su cuenta: así se nota también un worker caído o un horario que no
 * corrió.
 *
 * El aviso va directo al contenedor de Kuma por una red interna del compose, sin pasar por
 * Cloudflare. La ficha (la parte final de la URL de push) solo deja marcar ese monitor, como el
 * DSN de Sentry: va en `.env` y nunca se escribe en los logs.
 */

/** Lo que va después de `/api/push/` en la URL que da Kuma; igual que en respaldos.sh. */
const FICHA = /^[A-Za-z0-9_-]{8,128}$/;

/** El servicio `kuma` del compose, visto desde el worker. */
export const URL_KUMA_COMPOSE = 'http://kuma:3001';

/** Un aviso que tarda más no frena el trabajo: si no llega, Kuma avisa igual. */
const ESPERA_MS = 10_000;

/** Kuma guarda el mensaje del latido; corto y en una línea. */
const LARGO_MENSAJE = 200;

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
  const base = (opciones.base ?? URL_KUMA_COMPOSE).replace(/\/+$/, '');
  const pedir = opciones.pedir ?? fetch;
  return async (estado, mensaje) => {
    const parametros = new URLSearchParams({
      status: estado,
      msg: mensaje.replace(/[\r\n]+/g, ' ').slice(0, LARGO_MENSAJE),
      ping: '',
    });
    try {
      const respuesta = await pedir(`${base}/api/push/${ficha}?${parametros.toString()}`, {
        // Una redirección no es Kuma: no se sigue (docs/03 §41).
        redirect: 'error',
        signal: AbortSignal.timeout(ESPERA_MS),
      });
      const cuerpo: unknown = await respuesta.json().catch(() => null);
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
