/**
 * El filtro de salida de `worker-costos` (ADR-047): un proxy HTTP que solo acepta `CONNECT` a los
 * dominios de los proveedores, por el puerto 443. `worker-costos` no tiene otra salida a internet
 * (su red es interna): aunque alguien ejecutara código en él, solo podría hablar con estos
 * dominios. No ve el contenido: el TLS va de punta a punta entre el lector y el proveedor.
 */
import { lookup as dnsLookup, type LookupOptions } from 'node:dns';
import { BlockList, connect, isIP, type Socket } from 'node:net';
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

/**
 * Direcciones que nunca son un proveedor: privadas, locales, de enlace y reservadas. BlockList de
 * Node aplica las reglas IPv4 también a las IPv4 dentro de IPv6 (`::ffff:10.0.0.1`).
 */
const NO_PUBLICAS = (() => {
  const lista = new BlockList();
  for (const [red, bits] of [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.168.0.0', 16],
    ['224.0.0.0', 3],
  ] as const) {
    lista.addSubnet(red, bits, 'ipv4');
  }
  for (const [red, bits] of [
    ['::', 128],
    ['::1', 128],
    ['fc00::', 7],
    ['fe80::', 10],
    ['ff00::', 8],
  ] as const) {
    lista.addSubnet(red, bits, 'ipv6');
  }
  return lista;
})();

/** Si la IP resuelta es pública (un proveedor nunca vive en una red interna). */
export function esIpPublica(ip: string): boolean {
  const familia = isIP(ip);
  if (familia === 0) return false;
  return !NO_PUBLICAS.check(ip, familia === 4 ? 'ipv4' : 'ipv6');
}

type Direccion = { address: string; family: number };

/** `lookup` de `net.connect` que no deja pasar direcciones internas. */
function buscarSoloPublicas(
  host: string,
  opciones: LookupOptions,
  listo: (error: Error | null, direccion: string | Direccion[], familia?: number) => void,
): void {
  dnsLookup(host, { ...opciones, all: true }, (error, direcciones) => {
    if (error) {
      listo(error, []);
      return;
    }
    const publicas = direcciones.filter((d) => esIpPublica(d.address));
    if (publicas.length === 0 || publicas.length !== direcciones.length) {
      listo(new Error('Dirección no pública'), []);
      return;
    }
    if (opciones.all) listo(null, publicas);
    else listo(null, publicas[0]?.address ?? '', publicas[0]?.family);
  });
}

/** Túneles abiertos a la vez: el lector usa uno o dos. */
export const MAX_TUNELES = 16;

export interface OpcionesFiltro {
  permitidos?: readonly string[];
  log?: (texto: string) => void;
  /** Solo para las pruebas: en producción, siempre el 443 y solo direcciones públicas. */
  puertoPermitido?: number;
  permitirInternas?: boolean;
}

export function crearFiltro({
  permitidos = DESTINOS_PERMITIDOS,
  log = () => undefined,
  puertoPermitido = 443,
  permitirInternas = false,
}: OpcionesFiltro = {}): Server {
  let abiertos = 0;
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
    if (abiertos >= MAX_TUNELES) {
      cliente.end('HTTP/1.1 503 Service Unavailable\r\nconnection: close\r\n\r\n');
      return;
    }
    abiertos += 1;
    let establecido = false;
    let cerrado = false;
    const remoto = connect({
      port: destino.puerto,
      host: destino.host,
      ...(permitirInternas ? {} : { lookup: buscarSoloPublicas }),
    });
    remoto.once('connect', () => {
      establecido = true;
      cliente.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (cabeza.length > 0) remoto.write(cabeza);
      remoto.pipe(cliente);
      cliente.pipe(remoto);
    });
    const cerrar = () => {
      if (cerrado) return;
      cerrado = true;
      abiertos -= 1;
      // Si no se pudo llegar al proveedor, el lector recibe un 502 y no un corte sin motivo.
      if (!establecido && cliente.writable) {
        cliente.end('HTTP/1.1 502 Bad Gateway\r\nconnection: close\r\n\r\n');
      } else {
        cliente.destroy();
      }
      remoto.destroy();
    };
    for (const s of [remoto, cliente]) {
      s.setTimeout(TOPE_MS, cerrar);
      s.on('error', cerrar);
      s.on('close', cerrar);
    }
  });
  return servidor;
}
