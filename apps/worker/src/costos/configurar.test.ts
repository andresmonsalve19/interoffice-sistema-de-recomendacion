import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { lectoresDeCostos } from './configurar.js';

const TABLA = 'proyecto-prueba.facturacion.gcp_billing_export_v1_01A2B3_C4D5E6_F7G8H9';
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const cuenta = Buffer.from(
  JSON.stringify({
    type: 'service_account',
    client_email: 'costos@proyecto-prueba.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  }),
).toString('base64');

function armar(entorno: Partial<Parameters<typeof lectoresDeCostos>[0]>) {
  const avisos: string[] = [];
  const lectores = lectoresDeCostos(
    {
      OPENAI_COSTOS_KEY: undefined,
      ANTHROPIC_COSTOS_KEY: undefined,
      GOOGLE_COSTOS_CUENTA: undefined,
      GOOGLE_COSTOS_TABLA: undefined,
      ...entorno,
    },
    (t) => avisos.push(t),
  );
  return { proveedores: Object.keys(lectores).sort(), avisos };
}

describe('lectoresDeCostos', () => {
  it('arma un lector por cada clave buena', () => {
    expect(
      armar({
        OPENAI_COSTOS_KEY: 'clave-admin-de-prueba-openai-0001',
        ANTHROPIC_COSTOS_KEY: 'sk-ant-admin01-x',
        GOOGLE_COSTOS_CUENTA: cuenta,
        GOOGLE_COSTOS_TABLA: TABLA,
      }),
    ).toEqual({ proveedores: ['ANTHROPIC', 'GOOGLE', 'OPENAI'], avisos: [] });
  });

  it('sin claves no arma ninguno', () => {
    expect(armar({})).toEqual({ proveedores: [], avisos: [] });
  });

  it('Google sin tabla válida, con una cuenta rota o con tabla sin cuenta: se omite con un aviso sin la clave', () => {
    const sinTabla = armar({ GOOGLE_COSTOS_CUENTA: cuenta, GOOGLE_COSTOS_TABLA: 'otra.cosa' });
    expect(sinTabla.proveedores).toEqual([]);
    expect(sinTabla.avisos[0]).toMatch(/GOOGLE_COSTOS_TABLA/);
    const rota = armar({
      GOOGLE_COSTOS_CUENTA: Buffer.from('{"type":"service_account","private_key":"-----x').toString(
        'base64',
      ),
      GOOGLE_COSTOS_TABLA: TABLA,
    });
    expect(rota.proveedores).toEqual([]);
    expect(rota.avisos).toEqual([
      '[costos] la cuenta de servicio de Google no es válida: no se lee Google.',
    ]);
    expect(armar({ GOOGLE_COSTOS_TABLA: TABLA }).avisos[0]).toMatch(/falta la cuenta/);
  });

  it('avisa si la de Anthropic no parece de administrador, sin mostrarla', () => {
    const r = armar({ ANTHROPIC_COSTOS_KEY: 'clave-normal-de-prueba-00000' });
    expect(r.proveedores).toEqual(['ANTHROPIC']);
    expect(r.avisos.join(' ')).not.toContain('clave-normal-de-prueba');
  });
});
