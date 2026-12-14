import { generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  ESPERA_RECARGA_MS,
  MAXIMO_RANCIAS_MS,
  TOPE_TOKEN,
  VerificadorAccess,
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
  const verificador = new VerificadorAccess(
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

describe('VerificadorAccess (8.2)', () => {
  it('acepta un token válido y pide las claves al equipo una sola vez', async () => {
    const { verificador, descargar } = armar();
    await expect(verificador.verificar(firmar(cargaValida()))).resolves.toBeUndefined();
    await expect(verificador.verificar(firmar(cargaValida()))).resolves.toBeUndefined();
    expect(descargar).toHaveBeenCalledTimes(1);
    expect(descargar).toHaveBeenCalledWith(`${EMISOR}/cdn-cgi/access/certs`);
  });

  it('acepta aud como texto y con varias audiencias', async () => {
    const { verificador } = armar();
    await expect(verificador.verificar(firmar(cargaValida({ aud: AUD })))).resolves.toBeUndefined();
    await expect(
      verificador.verificar(firmar(cargaValida({ aud: [OTRA_AUD, AUD] }))),
    ).resolves.toBeUndefined();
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
    ).resolves.toBeUndefined();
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
    await expect(verificador.verificar(firmar(cargaValida()))).resolves.toBeUndefined();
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
    await expect(verificador.verificar(conK2)).resolves.toBeUndefined();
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
    await expect(verificador.verificar(vigente)).resolves.toBeUndefined();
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
});
