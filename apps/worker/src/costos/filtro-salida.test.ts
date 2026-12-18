import { once } from 'node:events';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, describe, expect, it } from 'vitest';
import { crearFiltro, destinoPermitido, hostDeSentry } from './filtro-salida.js';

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
    filtro = crearFiltro(['localhost'], () => undefined, puertoDestino);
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
});
