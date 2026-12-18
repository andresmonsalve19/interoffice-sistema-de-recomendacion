import { createVerify, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  agrupar,
  asercionGoogle,
  filasAnthropic,
  filasGoogle,
  filasOpenAI,
  lectorAnthropic,
  lectorGoogle,
  lectorOpenAI,
  leerCuentaServicio,
  rangoDeLectura,
  TABLA_FACTURACION,
  URL_COSTOS_ANTHROPIC,
  URL_COSTOS_OPENAI,
  URL_TOKEN_GOOGLE,
} from './lectores.js';

const rango = { desde: new Date('2026-12-01T00:00:00Z'), hasta: new Date('2026-12-03T10:00:00Z') };
const dia1 = Date.UTC(2026, 11, 1) / 1000;
const dia2 = Date.UTC(2026, 11, 2) / 1000;

interface Llamada {
  url: string;
  init: RequestInit | undefined;
}

/** Un `fetch` falso que responde en orden y anota las llamadas. */
function falso(respuestas: { estado?: number; cuerpo: unknown }[]) {
  const llamadas: Llamada[] = [];
  const pedir = ((url: string, init?: RequestInit) => {
    llamadas.push({ url: String(url), init });
    const r = respuestas.shift();
    if (!r) throw new Error('Llamada de más.');
    return Promise.resolve(new Response(JSON.stringify(r.cuerpo), { status: r.estado ?? 200 }));
  }) as typeof fetch;
  return { pedir, llamadas };
}

describe('OpenAI', () => {
  it('suma por día en dólares y un día sin resultados vale 0', () => {
    const { filas, siguiente } = filasOpenAI({
      object: 'page',
      data: [
        {
          start_time: dia1,
          results: [
            { amount: { value: 0.06, currency: 'usd' } },
            { amount: { value: 1.2, currency: 'usd' } },
          ],
        },
        { start_time: dia2, results: [] },
      ],
      has_more: false,
      next_page: null,
    });
    expect(siguiente).toBeNull();
    expect(agrupar(filas)).toEqual([
      { dia: '2026-12-01', servicio: '', monto: '1.260000', moneda: 'USD' },
      { dia: '2026-12-02', servicio: '', monto: '0.000000', moneda: 'USD' },
    ]);
  });

  it('pide con la clave, sin redirecciones, y sigue las páginas', async () => {
    const { pedir, llamadas } = falso([
      {
        cuerpo: {
          data: [{ start_time: dia1, results: [{ amount: { value: 2, currency: 'usd' } }] }],
          has_more: true,
          next_page: 'pag2',
        },
      },
      {
        cuerpo: {
          data: [{ start_time: dia2, results: [{ amount: { value: 3, currency: 'usd' } }] }],
          has_more: false,
          next_page: null,
        },
      },
    ]);
    const filas = await lectorOpenAI('clave-admin-prueba-openai-0000', pedir)(rango);
    expect(filas.map((f) => f.monto)).toEqual(['2.000000', '3.000000']);
    expect(llamadas).toHaveLength(2);
    const primera = new URL(llamadas[0]?.url ?? '');
    expect(`${primera.origin}${primera.pathname}`).toBe(URL_COSTOS_OPENAI);
    expect(primera.searchParams.get('start_time')).toBe(String(dia1));
    expect(primera.searchParams.get('bucket_width')).toBe('1d');
    expect(new URL(llamadas[1]?.url ?? '').searchParams.get('page')).toBe('pag2');
    expect(llamadas[0]?.init?.redirect).toBe('error');
    expect(llamadas[0]?.init?.headers).toMatchObject({
      authorization: 'Bearer clave-admin-prueba-openai-0000',
    });
  });

  it('un error lleva solo el estado, nunca el cuerpo', async () => {
    const { pedir } = falso([{ estado: 401, cuerpo: { error: { message: 'clave de prueba' } } }]);
    await expect(
      lectorOpenAI('clave-admin-prueba-openai-0000', pedir)(rango),
    ).rejects.toMatchObject({
      name: 'HTTP_401',
      message: 'OpenAI respondió 401.',
    });
  });

  it('una respuesta con otra forma no se guarda', () => {
    expect(() => filasOpenAI({ data: [{ start_time: 'ayer', results: [] }] })).toThrow();
  });
});

describe('Anthropic', () => {
  it('los montos vienen en centavos como texto: se pasan a dólares sin redondear de más', () => {
    const { filas } = filasAnthropic({
      data: [
        {
          starting_at: '2026-12-01T00:00:00Z',
          ending_at: '2026-12-02T00:00:00Z',
          results: [
            { amount: '123.78912', currency: 'USD' },
            { amount: '0.5', currency: 'USD' },
          ],
        },
        { starting_at: '2026-12-02T00:00:00Z', ending_at: '2026-12-03T00:00:00Z', results: [] },
      ],
      has_more: false,
      next_page: null,
    });
    expect(agrupar(filas)).toEqual([
      { dia: '2026-12-01', servicio: '', monto: '1.242891', moneda: 'USD' },
      { dia: '2026-12-02', servicio: '', monto: '0.000000', moneda: 'USD' },
    ]);
  });

  it('pide con la clave en x-api-key y la versión de la API', async () => {
    const balde = (dia: string) => ({ starting_at: `${dia}T00:00:00Z`, results: [] });
    const { pedir, llamadas } = falso([
      {
        cuerpo: {
          data: [balde('2026-12-01'), balde('2026-12-02')],
          has_more: false,
          next_page: null,
        },
      },
    ]);
    await lectorAnthropic('clave-admin-prueba-anthropic-00', pedir)(rango);
    const url = new URL(llamadas[0]?.url ?? '');
    expect(`${url.origin}${url.pathname}`).toBe(URL_COSTOS_ANTHROPIC);
    expect(url.searchParams.get('starting_at')).toBe('2026-12-01T00:00:00.000Z');
    expect(llamadas[0]?.init?.headers).toMatchObject({
      'x-api-key': 'clave-admin-prueba-anthropic-00',
      'anthropic-version': '2023-06-01',
    });
  });

  it('si falta un día terminado del rango, la lectura está incompleta y no se guarda', async () => {
    const { pedir } = falso([
      {
        cuerpo: {
          data: [{ starting_at: '2026-12-01T00:00:00Z', results: [] }],
          has_more: false,
          next_page: null,
        },
      },
    ]);
    // El rango termina el 3 a las 10:00: el 1 y el 2 están terminados; falta el 2.
    await expect(
      lectorAnthropic('clave-admin-prueba-anthropic-00', pedir)(rango),
    ).rejects.toMatchObject({
      name: 'LecturaIncompleta',
    });
  });

  it('«hay más» sin la página siguiente es una respuesta incompleta', () => {
    expect(() => filasAnthropic({ data: [], has_more: true, next_page: null })).toThrow(
      expect.objectContaining({ name: 'LecturaIncompleta' }) as Error,
    );
  });

  it('rechaza un monto que no es un decimal', () => {
    expect(() =>
      filasAnthropic({
        data: [
          { starting_at: '2026-12-01T00:00:00Z', results: [{ amount: '1e9', currency: 'USD' }] },
        ],
        has_more: false,
        next_page: null,
      }),
    ).toThrow();
  });
});

describe('Google', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const cuenta = leerCuentaServicio(
    JSON.stringify({
      type: 'service_account',
      client_email: 'costos@proyecto-prueba.iam.gserviceaccount.com',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    }),
  );
  const tabla = 'proyecto-prueba.facturacion.gcp_billing_export_v1_01A2B3_C4D5E6_F7G8H9';

  it('la tabla se valida entera: nada que se pueda colar en la consulta', () => {
    expect(TABLA_FACTURACION.test(tabla)).toBe(true);
    for (const mala of [
      'proyecto-prueba.facturacion.otra_tabla',
      'proyecto-prueba.facturacion.gcp_billing_export_v1_X`; DROP TABLE x; --',
      'proyecto-prueba.facturacion.gcp_billing_export_v1_X WHERE 1=1',
      'p.facturacion.gcp_billing_export_v1_X',
    ]) {
      expect(TABLA_FACTURACION.test(mala)).toBe(false);
    }
    expect(() => lectorGoogle(cuenta, 'otra.cosa.tabla')).toThrow();
  });

  it('firma la aserción con la clave de la cuenta, de solo lectura de BigQuery', () => {
    const jwt = asercionGoogle(cuenta, new Date('2026-12-17T00:00:00Z'));
    const [cabecera, cuerpo, firma] = jwt.split('.');
    const valida = createVerify('RSA-SHA256')
      .update(`${cabecera}.${cuerpo}`)
      .verify(publicKey, Buffer.from(firma ?? '', 'base64url'));
    expect(valida).toBe(true);
    const datos = JSON.parse(Buffer.from(cuerpo ?? '', 'base64url').toString()) as Record<
      string,
      unknown
    >;
    expect(datos).toMatchObject({
      iss: 'costos@proyecto-prueba.iam.gserviceaccount.com',
      scope: 'https://www.googleapis.com/auth/bigquery.readonly',
      aud: URL_TOKEN_GOOGLE,
    });
  });

  it('pide el token, consulta con parámetros y un tope de bytes, y lee costo neto por servicio', async () => {
    const { pedir, llamadas } = falso([
      { cuerpo: { access_token: 'ya29.token-de-prueba', expires_in: 3599 } },
      {
        cuerpo: {
          jobComplete: true,
          rows: [
            { f: [{ v: '2026-12-01' }, { v: 'Vertex AI' }, { v: 'COP' }, { v: '1234.5' }] },
            { f: [{ v: '2026-12-01' }, { v: null }, { v: 'COP' }, { v: '-2.5E-1' }] },
          ],
        },
      },
    ]);
    const filas = await lectorGoogle(cuenta, tabla, pedir)(rango);
    expect(filas).toEqual([
      { dia: '2026-12-01', servicio: 'Vertex AI', monto: '1234.500000', moneda: 'COP' },
      { dia: '2026-12-01', servicio: 'Sin servicio', monto: '-0.250000', moneda: 'COP' },
    ]);
    expect(llamadas[0]?.url).toBe(URL_TOKEN_GOOGLE);
    expect(llamadas[1]?.url).toBe(
      'https://bigquery.googleapis.com/bigquery/v2/projects/proyecto-prueba/queries',
    );
    const consulta = JSON.parse(llamadas[1]?.init?.body as string) as Record<string, unknown>;
    expect(consulta).toMatchObject({
      useLegacySql: false,
      parameterMode: 'NAMED',
      maximumBytesBilled: '2000000000',
    });
    expect(String(consulta['query'])).toContain(`\`${tabla}\``);
    expect(String(consulta['query'])).not.toContain('2026-12');
    expect(llamadas[1]?.init?.headers).toMatchObject({
      authorization: 'Bearer ya29.token-de-prueba',
    });
  });

  it('una consulta que no terminó es un error, no un día en 0', () => {
    expect(() => filasGoogle({ jobComplete: false })).toThrow(/no terminó/);
  });
});

it('el rango va de la medianoche UTC de hace N días hasta ahora, sin pedir el futuro', () => {
  const ahora = new Date('2026-12-17T15:30:00Z');
  expect(rangoDeLectura(ahora, 35)).toEqual({
    desde: new Date('2026-11-12T00:00:00Z'),
    hasta: ahora,
  });
});
