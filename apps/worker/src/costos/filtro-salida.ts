/**
 * El filtro de salida de `worker-costos` (ADR-047): un proxy HTTP que solo acepta `CONNECT` a los
 * dominios de los proveedores, por el puerto 443. `worker-costos` no tiene otra salida a internet
 * (su red es interna): aunque alguien ejecutara código en él, solo podría hablar con estos
 * dominios. No ve el contenido: el TLS va de punta a punta entre el lector y el proveedor.
 */
import { connect, type Socket } from 'node:net';
import { createServer, type Server } from 'node:http';

/** Los únicos destinos permitidos. Un proveedor nuevo agrega aquí su dominio. */
export const DESTINOS_PERMITIDOS = [
  'api.openai.com',
  'api.anthropic.com',
  'oauth2.googleapis.com',
  'bigquery.googleapis.com',
] as const;

const TOPE_MS = 30_000;

/** El host de Sentry del DSN (para reportar los errores del lector), o `null`. */
export function hostDeSentry(dsn: string | undefined): string | null {
  if (!dsn) return null;
  try {
    const url = new URL(dsn);
    return url.protocol === 'https:' && /^[a-z0-9.-]{1,253}$/.test(url.hostname)
      ? url.hostname
      : null;
  } catch {
    return null;
  }
}

/** `host:443` de un destino permitido, o `null`. */
export function destinoPermitido(
  url: string | undefined,
  permitidos: readonly string[] = DESTINOS_PERMITIDOS,
  puertoPermitido = 443,
): { host: string; puerto: number } | null {
  if (!url) return null;
  const partes = /^([a-z0-9.-]{1,253}):(\d{1,5})$/.exec(url.toLowerCase());
  if (!partes) return null;
  const [, host, puerto] = partes as unknown as [string, string, string];
  if (Number(puerto) !== puertoPermitido || !permitidos.includes(host)) return null;
  return { host, puerto: puertoPermitido };
}

export function crearFiltro(
  permitidos: readonly string[] = DESTINOS_PERMITIDOS,
  log: (texto: string) => void = () => undefined,
  /** Solo para las pruebas: en producción, siempre el 443. */
  puertoPermitido = 443,
): Server {
  const servidor = createServer((_pedido, respuesta) => {
    // Solo CONNECT (HTTPS): nada de HTTP plano ni de pedidos directos al proxy.
    respuesta.writeHead(405, { connection: 'close' }).end();
  });
  servidor.on('connect', (pedido, socket, cabeza) => {
    const cliente = socket as Socket;
    const destino = destinoPermitido(pedido.url, permitidos, puertoPermitido);
    if (!destino) {
      log(`[filtro] rechazado: ${String(pedido.url).slice(0, 80)}`);
      cliente.end('HTTP/1.1 403 Forbidden\r\nconnection: close\r\n\r\n');
      return;
    }
    const remoto = connect(destino.puerto, destino.host, () => {
      cliente.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (cabeza.length > 0) remoto.write(cabeza);
      remoto.pipe(cliente);
      cliente.pipe(remoto);
    });
    for (const s of [remoto, cliente]) {
      s.setTimeout(TOPE_MS, () => s.destroy());
      s.on('error', () => {
        remoto.destroy();
        cliente.destroy();
      });
    }
  });
  return servidor;
}
