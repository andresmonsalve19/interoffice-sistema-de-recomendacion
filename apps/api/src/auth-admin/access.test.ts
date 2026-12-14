import { generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  descargarClaves,
  ESPERA_RECARGA_MS,
  HOLGURA_RELOJ_S,
  MAXIMO_RANCIAS_MS,
  normalizarRuta,
  TOPE_TOKEN,
  VerificadorCloudflareAccess,
  VIGENCIA_CLAVES_MS,
} from './access.js';

const EQUIPO = 'equipo-prueba.cloudflareaccess.com';
const EMISOR = `https://${EQUIPO}`;
const AUD = 'a'.repeat(64);
const OTRA_AUD = 'b'.repeat(64);
const INICIO = Date.UTC(2026, 11, 14, 12, 0, 0);

function parDeClaves(bits = 2048) {
  return generateKeyPairSync('rsa', { modulusLength: bits });
}

const principal = parDeClaves();
const otra = parDeClaves();

function jwk(publica: KeyObject, kid: string, extra: Record<string, unknown> = {}) {
  return { ...publica.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig', ...extra };
}

const b64 = (valor: unknown) => Buffer.from(JSON.stringify(valor)).toString('base64url');

function firmar(
  carga: Record<string, unknown>,
  {
    privada = principal.privateKey,
    cabecera = { alg: 'RS256', kid: 'k1', typ: 'JWT' },
  }: { privada?: KeyObject; cabecera?: Record<string, unknown> } = {},
) {
  const datos = `${b64(cabecera)}.${b64(carga)}`;
  return `${datos}.${sign('sha256', Buffer.from(datos), privada).toString('base64url')}`;
}

const segundos = (ms: number) => Math.floor(ms / 1000);
const cargaValida = (extra: Record<string, unknown> = {}) => ({
  iss: EMISOR,
  aud: [AUD],
  exp: segundos(INICIO) + 3600,
  nbf: segundos(INICIO) - 10,
  iat: segundos(INICIO) - 10,
  email: 'admin@ejemplo.co',
  type: 'app',
  ...extra,
});

function armar(documento: unknown = { keys: [jwk(principal.publicKey, 'k1')] }) {
  let reloj = INICIO;
  const descargar = vi.fn((_url: string) => Promise.resolve(documento));
  const avisos: string[] = [];
  const verificador = new VerificadorCloudflareAccess(
    { equipo: EQUIPO, auds: [AUD] },
    { descargar, ahora: () => reloj, avisar: (m) => avisos.push(m) },
  );
  return {
    verificador,
    descargar,
    avisos,
    avanzar: (ms: number) => {
      reloj += ms;
    },
  };
}

const rechazado = { codigo: 'acceso_denegado' };

/** Una promesa que la prueba resuelve o rechaza cuando quiere (una descarga lenta). */
function diferida<T>() {
  let resolver!: (valor: T) => void;
  let rechazar!: (error: Error) => void;
  const promesa = new Promise<T>((si, no) => {
    resolver = si;
    rechazar = no;
  });
  return { promesa, resolver, rechazar };
}

/**
 * El token más largo que no pasa de `largo` caracteres, con un campo de relleno. El largo se
 * calcula sin firmar (la firma de 2048 bits siempre ocupa lo mismo); se firma una sola vez.
 */
function tokenDeHasta(largo: number) {
  const largoFirma = firmar(cargaValida()).split('.')[2]?.length ?? 0;
  const cabecera = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' });
  const largoCon = (relleno: number) =>
    cabecera.length + b64(cargaValida({ relleno: 'x'.repeat(relleno) })).length + largoFirma + 2;
  let relleno = 0;
  while (largoCon(relleno + 1) <= largo) relleno++;
  return firmar(cargaValida({ relleno: 'x'.repeat(relleno) }));
}

describe('VerificadorCloudflareAccess (8.2)', () => {
  it('acepta un token válido y pide las claves al equipo una sola vez', async () => {
    const { verificador, descargar } = armar();
    await expect(verificador.verificar(firmar(cargaValida()))).resolves.toBeDefined();
    await expect(verificador.verificar(firmar(cargaValida()))).resolves.toBeDefined();
    expect(descargar).toHaveBeenCalledTimes(1);
    expect(descargar).toHaveBeenCalledWith(`${EMISOR}/cdn-cgi/access/certs`);
  });

  it('acepta aud como texto y con varias audiencias', async () => {
    const { verificador } = armar();
    await expect(verificador.verificar(firmar(cargaValida({ aud: AUD })))).resolves.toBeDefined();
    await expect(
      verificador.verificar(firmar(cargaValida({ aud: [OTRA_AUD, AUD] }))),
    ).resolves.toBeDefined();
  });

  it.each([
    ['sin cabecera', undefined],
    ['cabecera repetida', ['x.y.z', 'x.y.z']],
    ['vacía', ''],
    ['dos partes', 'abc.def'],
    ['caracteres fuera de base64url', 'a+b.c.d'],
    ['demasiado larga', `${'a'.repeat(TOPE_TOKEN)}.b.c`],
    ['cabecera que no es JSON', 'bm8.e30.e30'],
  ])('rechaza un token %s', async (_caso, cabecera) => {
    const { verificador, descargar } = armar();
    await expect(verificador.verificar(cabecera)).rejects.toMatchObject(rechazado);
    expect(descargar).not.toHaveBeenCalled();
  });

  it.each([
    ['otro emisor', { iss: 'https://otro.cloudflareaccess.com' }],
    ['emisor sin https', { iss: `http://${EQUIPO}` }],
    ['otra audiencia', { aud: [OTRA_AUD] }],
    ['audiencia vacía', { aud: [] }],
    ['vencido', { exp: segundos(INICIO) - 61 }],
    ['sin exp', { exp: undefined }],
    ['exp como texto', { exp: String(segundos(INICIO) + 3600) }],
    ['aún no válido (nbf)', { nbf: segundos(INICIO) + 61 }],
    ['emitido en el futuro (iat)', { iat: segundos(INICIO) + 61 }],
  ])('rechaza un token con %s', async (_caso, cambio) => {
    const { verificador } = armar();
    await expect(verificador.verificar(firmar(cargaValida(cambio)))).rejects.toMatchObject(
      rechazado,
    );
  });

  it('tolera 60 s de diferencia de reloj', async () => {
    const { verificador } = armar();
    const t = segundos(INICIO);
    await expect(
      verificador.verificar(firmar(cargaValida({ exp: t - 50, nbf: t + 50, iat: t + 50 }))),
    ).resolves.toBeDefined();
  });

  it('rechaza una firma de otra clave, alterada o con otro algoritmo', async () => {
    const { verificador } = armar();
    await expect(
      verificador.verificar(firmar(cargaValida(), { privada: otra.privateKey })),
    ).rejects.toMatchObject(rechazado);

    const [cab, , firma] = firmar(cargaValida()).split('.');
    const alterado = `${cab}.${b64(cargaValida({ aud: [AUD], email: 'otro@x.co' }))}.${firma}`;
    await expect(verificador.verificar(alterado)).rejects.toMatchObject(rechazado);

    for (const alg of ['none', 'HS256', 'RS512', 'PS256']) {
      await expect(
        verificador.verificar(firmar(cargaValida(), { cabecera: { alg, kid: 'k1' } })),
      ).rejects.toMatchObject(rechazado);
    }
    const sinFirma = `${b64({ alg: 'none', kid: 'k1' })}.${b64(cargaValida())}.`;
    await expect(verificador.verificar(sinFirma)).rejects.toMatchObject(rechazado);
  });

  it('ignora en el documento las claves que no son RSA de firma RS256 de 2048 bits o más', async () => {
    const chica = parDeClaves(1024);
    const { verificador } = armar({
      keys: [
        jwk(principal.publicKey, 'k1'),
        jwk(chica.publicKey, 'chica'),
        jwk(otra.publicKey, 'cifrado', { use: 'enc' }),
        jwk(otra.publicKey, 'ps', { alg: 'PS256' }),
        { kty: 'oct', kid: 'simetrica', k: 'c2VjcmV0bw' },
      ],
    });
    await expect(verificador.verificar(firmar(cargaValida()))).resolves.toBeDefined();
    await expect(
      verificador.verificar(
        firmar(cargaValida(), {
          privada: chica.privateKey,
          cabecera: { alg: 'RS256', kid: 'chica' },
        }),
      ),
    ).rejects.toMatchObject(rechazado);
    for (const kid of ['cifrado', 'ps']) {
      await expect(
        verificador.verificar(
          firmar(cargaValida(), { privada: otra.privateKey, cabecera: { alg: 'RS256', kid } }),
        ),
      ).rejects.toMatchObject(rechazado);
    }
  });

  it('un kid desconocido vuelve a pedir las claves, pero no más de una vez cada 30 s', async () => {
    const documento = { keys: [jwk(principal.publicKey, 'k1')] };
    const { verificador, descargar, avanzar } = armar(documento);
    await verificador.verificar(firmar(cargaValida()));
    const conK2 = firmar(cargaValida(), {
      privada: otra.privateKey,
      cabecera: { alg: 'RS256', kid: 'k2' },
    });
    avanzar(ESPERA_RECARGA_MS);
    await expect(verificador.verificar(conK2)).rejects.toMatchObject(rechazado);
    expect(descargar).toHaveBeenCalledTimes(2);
    await expect(verificador.verificar(conK2)).rejects.toMatchObject(rechazado);
    expect(descargar).toHaveBeenCalledTimes(2);

    // Rotación: Cloudflare publica la clave nueva y, pasados 30 s, se acepta.
    documento.keys.push(jwk(otra.publicKey, 'k2'));
    avanzar(ESPERA_RECARGA_MS);
    await expect(verificador.verificar(conK2)).resolves.toBeDefined();
    expect(descargar).toHaveBeenCalledTimes(3);
  });

  it('vuelve a pedir las claves cada hora', async () => {
    const { verificador, descargar, avanzar } = armar();
    await verificador.verificar(firmar(cargaValida()));
    avanzar(VIGENCIA_CLAVES_MS);
    await verificador.verificar(firmar(cargaValida({ exp: segundos(INICIO) + 7200 })));
    expect(descargar).toHaveBeenCalledTimes(2);
  });

  it('las solicitudes simultáneas al arrancar comparten una descarga', async () => {
    const { verificador, descargar } = armar();
    const token = firmar(cargaValida());
    await Promise.all([1, 2, 3].map(() => verificador.verificar(token)));
    expect(descargar).toHaveBeenCalledTimes(1);
  });

  it('sin claves responde 503 y no reintenta en cada solicitud', async () => {
    const { verificador, descargar, avisos, avanzar } = armar();
    descargar.mockRejectedValue(new Error('caído'));
    const token = firmar(cargaValida());
    await expect(verificador.verificar(token)).rejects.toMatchObject({
      codigo: 'servicio_no_disponible',
    });
    await expect(verificador.verificar(token)).rejects.toMatchObject({
      codigo: 'servicio_no_disponible',
    });
    expect(descargar).toHaveBeenCalledTimes(1);
    expect(avisos[0]).toMatch(/No se pudieron descargar las claves de Cloudflare Access: caído/);
    expect(avisos.join()).not.toContain(token);
    avanzar(ESPERA_RECARGA_MS);
    await expect(verificador.verificar(token)).rejects.toMatchObject({
      codigo: 'servicio_no_disponible',
    });
    expect(descargar).toHaveBeenCalledTimes(2);
  });

  it('si Cloudflare no responde, las claves descargadas valen hasta 24 h', async () => {
    const { verificador, descargar, avanzar } = armar();
    await verificador.verificar(firmar(cargaValida()));
    descargar.mockRejectedValue(new Error('caído'));
    avanzar(MAXIMO_RANCIAS_MS - 1000);
    const vigente = firmar(cargaValida({ exp: segundos(INICIO + MAXIMO_RANCIAS_MS) + 3600 }));
    await expect(verificador.verificar(vigente)).resolves.toBeDefined();
    avanzar(1000);
    await expect(verificador.verificar(vigente)).rejects.toMatchObject({
      codigo: 'servicio_no_disponible',
    });
  });

  it('un documento sin claves utilizables cuenta como una descarga fallida', async () => {
    const { verificador, avisos } = armar({ keys: [{ kty: 'EC', kid: 'k1' }] });
    await expect(verificador.verificar(firmar(cargaValida()))).rejects.toMatchObject({
      codigo: 'servicio_no_disponible',
    });
    expect(avisos).toHaveLength(1);
  });

  it('devuelve el correo y el sub de quien pasó por Access', async () => {
    const { verificador } = armar();
    await expect(verificador.verificar(firmar(cargaValida({ sub: 'u-1' })))).resolves.toEqual({
      correo: 'admin@ejemplo.co',
      sub: 'u-1',
    });
  });

  it('rechaza un token con la cabecera crit', async () => {
    const { verificador } = armar();
    const token = firmar(cargaValida(), {
      cabecera: { alg: 'RS256', kid: 'k1', crit: ['exp'] },
    });
    await expect(verificador.verificar(token)).rejects.toMatchObject(rechazado);
  });

  it('en los límites: exp con 60 s justos se rechaza y un token del tope se acepta', async () => {
    const { verificador } = armar();
    const t = segundos(INICIO);
    await expect(
      verificador.verificar(firmar(cargaValida({ exp: t - HOLGURA_RELOJ_S }))),
    ).rejects.toMatchObject(rechazado);
    await expect(
      verificador.verificar(firmar(cargaValida({ exp: t - HOLGURA_RELOJ_S + 1 }))),
    ).resolves.toBeDefined();
    const alTope = tokenDeHasta(TOPE_TOKEN);
    expect(alTope.length).toBeGreaterThan(TOPE_TOKEN - 3);
    await expect(verificador.verificar(alTope)).resolves.toBeDefined();
    const pasado = tokenDeHasta(TOPE_TOKEN + 3);
    expect(pasado.length).toBeGreaterThan(TOPE_TOKEN);
    await expect(verificador.verificar(pasado)).rejects.toMatchObject(rechazado);
  });

  it('una clave malformada en el documento no descarta las demás', async () => {
    const { verificador, avisos } = armar({
      keys: [{ kty: 'RSA', kid: 'rota', n: '!!', e: 'AQAB' }, jwk(principal.publicKey, 'k1')],
    });
    await expect(verificador.verificar(firmar(cargaValida()))).resolves.toBeDefined();
    expect(avisos).toHaveLength(0);
  });

  it('con un kid conocido no espera la recarga horaria aunque Cloudflare tarde', async () => {
    const { verificador, descargar, avanzar } = armar();
    await verificador.verificar(firmar(cargaValida()));
    const lenta = diferida<unknown>();
    descargar.mockReturnValueOnce(lenta.promesa);
    avanzar(VIGENCIA_CLAVES_MS);
    const token = firmar(cargaValida({ exp: segundos(INICIO) + 7200 }));
    await expect(verificador.verificar(token)).resolves.toBeDefined();
    await expect(verificador.verificar(token)).resolves.toBeDefined();
    expect(descargar).toHaveBeenCalledTimes(2);
    lenta.resolver({ keys: [jwk(principal.publicKey, 'k1')] });
  });

  it('las solicitudes que esperan una descarga lenta que falla reciben todas 503', async () => {
    const { verificador, descargar } = armar();
    const lenta = diferida<unknown>();
    descargar.mockReturnValueOnce(lenta.promesa);
    const token = firmar(cargaValida());
    const esperas = [1, 2, 3].map(() => verificador.verificar(token));
    lenta.rechazar(new Error('lento y caído'));
    for (const espera of esperas) {
      await expect(espera).rejects.toMatchObject({ codigo: 'servicio_no_disponible' });
    }
    expect(descargar).toHaveBeenCalledTimes(1);
  });

  it('tras una rotación, el kid que sale del documento deja de valer', async () => {
    const documento = { keys: [jwk(principal.publicKey, 'k1')] };
    const { verificador, avanzar } = armar(documento);
    const conK1 = () => firmar(cargaValida({ exp: segundos(INICIO) + 7200 }));
    await verificador.verificar(conK1());
    documento.keys = [jwk(otra.publicKey, 'k2')];
    avanzar(VIGENCIA_CLAVES_MS);
    // Esta solicitud usa la clave en caché y dispara la recarga por detrás.
    await expect(verificador.verificar(conK1())).resolves.toBeDefined();
    await Promise.resolve();
    await expect(verificador.verificar(conK1())).rejects.toMatchObject(rechazado);
  });
});

describe('descargarClaves (8.2)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const URL_CLAVES = `${EMISOR}/cdn-cgi/access/certs`;
  const responder = (respuesta: Response) => {
    const falso = vi.fn((_url: string, _opciones?: RequestInit) => Promise.resolve(respuesta));
    vi.stubGlobal('fetch', falso);
    return falso;
  };

  it('pide el documento sin seguir redirecciones y con tiempo acotado', async () => {
    const falso = responder(Response.json({ keys: [] }));
    await expect(descargarClaves(URL_CLAVES)).resolves.toEqual({ keys: [] });
    const opciones = falso.mock.calls[0]?.[1];
    expect(opciones?.redirect).toBe('error');
    expect(opciones?.signal).toBeInstanceOf(AbortSignal);
  });

  it('falla con una respuesta que no es 2xx', async () => {
    responder(new Response('no', { status: 502 }));
    await expect(descargarClaves(URL_CLAVES)).rejects.toThrow(/respondieron 502/);
  });

  it('falla con un JSON inválido', async () => {
    responder(new Response('{no es json'));
    await expect(descargarClaves(URL_CLAVES)).rejects.toThrow(SyntaxError);
  });

  it('corta un documento de más de 64 KB, lo anuncie o no', async () => {
    const grande = 'x'.repeat(64 * 1024 + 1);
    responder(new Response(grande, { headers: { 'content-length': String(grande.length) } }));
    await expect(descargarClaves(URL_CLAVES)).rejects.toThrow(/demasiado grande/);
    // Sin content-length: el cuerpo llega por partes y se corta al pasar el tope en bytes.
    const flujo = new ReadableStream<Uint8Array>({
      start(control) {
        // 33 000 caracteres de 2 bytes: 66 000 bytes, aunque solo 33 000 caracteres.
        control.enqueue(new TextEncoder().encode('ñ'.repeat(33_000)));
        control.close();
      },
    });
    responder(new Response(flujo));
    await expect(descargarClaves(URL_CLAVES)).rejects.toThrow(/demasiado grande/);
  });
});

describe('normalizarRuta (8.2)', () => {
  it.each([
    ['/admin-api/prueba?x=1', '/admin-api/prueba'],
    ['/%61dmin-api/no-existe', '/admin-api/no-existe'],
    ['//admin-api//prueba', '/admin-api/prueba'],
    ['/ADMIN-API/Prueba', '/admin-api/prueba'],
    ['/admin-api;a/prueba', '/admin-api'],
    ['/admin-api%2Fprueba', '/admin-api/prueba'],
    ['http://otro.host/admin-api/x', '/admin-api/x'],
    ['/%E0%A4%A/admin-api', '/%e0%a4%a/admin-api'],
    ['/api/prueba', '/api/prueba'],
  ])('%s → %s', (url, esperada) => {
    expect(normalizarRuta(url)).toBe(esperada);
  });
});
