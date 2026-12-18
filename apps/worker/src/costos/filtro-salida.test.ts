import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, describe, expect, it } from 'vitest';
import { crearFiltro, destinoPermitido, esIpPublica, hostDeSentry } from './filtro-salida.js';

describe('destinoPermitido', () => {
  it('solo los dominios de los proveedores por el 443', () => {
    expect(destinoPermitido('api.openai.com:443')).toEqual({ host: 'api.openai.com', puerto: 443 });
    expect(destinoPermitido('API.Anthropic.com:443')).toMatchObject({ host: 'api.anthropic.com' });
    for (const malo of [
      'api.openai.com:80',
      'evil.com:443',
      'api.openai.com.evil.com:443',
      '169.254.169.254:443',
      'api.openai.com',
      'api.openai.com:443/x',
      undefined,
    ]) {
      expect(destinoPermitido(malo), String(malo)).toBeNull();
    }
  });
});

describe('esIpPublica', () => {
  it('rechaza las direcciones internas, también las IPv4 dentro de IPv6', () => {
    expect(esIpPublica('104.18.33.45')).toBe(true);
    expect(esIpPublica('2606:4700::6810:84e5')).toBe(true);
    for (const interna of [
      '10.1.2.3',
      '172.30.10.10',
      '192.168.1.1',
      '127.0.0.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      '::ffff:10.0.0.1',
      'fd00::1',
      'fe80::1',
      'no-es-ip',
    ]) {
      expect(esIpPublica(interna), interna).toBe(false);
    }
  });
});

describe('hostDeSentry', () => {
  it('solo el host de un DSN https', () => {
    expect(hostDeSentry('https://abc@o1.ingest.us.sentry.io/2')).toBe('o1.ingest.us.sentry.io');
    expect(hostDeSentry('http://abc@o1.ingest.us.sentry.io/2')).toBeNull();
    expect(hostDeSentry('no es una url')).toBeNull();
    expect(hostDeSentry(undefined)).toBeNull();
  });
});

describe('el filtro', () => {
  let filtro: Server;
  let destino: Server;
  afterAll(() => {
    filtro.close();
    destino.close();
  });

  async function conectar(puertoFiltro: number, a: string): Promise<number> {
    const pedido = request({ host: '127.0.0.1', port: puertoFiltro, method: 'CONNECT', path: a });
    pedido.end();
    type Respuesta = { statusCode: number };
    type Tunel = { destroy: () => void };
    const conectado = once(pedido, 'connect').then((x) => x as [Respuesta, Tunel]);
    const rechazado = once(pedido, 'response').then((x) => [x[0] as Respuesta, null] as const);
    const [respuesta, socket] = await Promise.race([conectado, rechazado]);
    socket?.destroy();
    return respuesta.statusCode;
  }

  it('abre el túnel a un destino permitido y rechaza los demás', async () => {
    destino = createServer().listen(0, '127.0.0.1');
    await once(destino, 'listening');
    const puertoDestino = (destino.address() as AddressInfo).port;
    // En la prueba, el destino local hace de proveedor: sin permisos no se escucha en el 443.
    filtro = crearFiltro({
      permitidos: ['localhost'],
      puertoPermitido: puertoDestino,
      permitirInternas: true,
    });
    filtro.listen(0, '127.0.0.1');
    await once(filtro, 'listening');
    const puerto = (filtro.address() as AddressInfo).port;
    expect(await conectar(puerto, `localhost:${puertoDestino}`)).toBe(200);
    expect(await conectar(puerto, `localhost:${puertoDestino + 1}`)).toBe(403);
    expect(await conectar(puerto, `evil.com:${puertoDestino}`)).toBe(403);
    const plano = await new Promise<number>((listo) => {
      request({ host: '127.0.0.1', port: puerto, path: 'http://evil.com/' }, (r) =>
        listo(r.statusCode ?? 0),
      ).end();
    });
    expect(plano).toBe(405);
  });

  it('fetch de Node con NODE_USE_ENV_PROXY sí pasa por el filtro (si no, saldría directo)', async () => {
    const vistos: string[] = [];
    const otro = crearFiltro({ permitidos: [], log: (texto) => vistos.push(texto) });
    otro.listen(0, '127.0.0.1');
    await once(otro, 'listening');
    const puerto = (otro.address() as AddressInfo).port;
    // Sin red: el filtro rechaza el CONNECT y fetch falla; lo que importa es que llegó al filtro.
    await new Promise<void>((listo) => {
      execFile(
        process.execPath,
        ['-e', "fetch('https://destino-de-prueba.invalid/').catch(() => {}).finally(() => {})"],
        {
          env: {
            ...process.env,
            NODE_USE_ENV_PROXY: '1',
            HTTPS_PROXY: `http://127.0.0.1:${puerto}`,
            NO_PROXY: '',
          },
          timeout: 15_000,
        },
        () => listo(),
      );
    });
    otro.close();
    expect(vistos).toEqual(['[filtro] rechazado: destino-de-prueba.invalid:443']);
  });

  it('con internas prohibidas, un destino permitido que resuelve a la red local da 502', async () => {
    const local = crearFiltro({ permitidos: ['localhost'], puertoPermitido: 443 });
    local.listen(0, '127.0.0.1');
    await once(local, 'listening');
    const puerto = (local.address() as AddressInfo).port;
    expect(await conectar(puerto, 'localhost:443')).toBe(502);
    local.close();
  });
});
