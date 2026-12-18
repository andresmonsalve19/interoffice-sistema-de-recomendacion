import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { armadorDeLectores } from './configurar.js';

const TABLA = 'proyecto-prueba.facturacion.gcp_billing_export_v1_01A2B3_C4D5E6_F7G8H9';
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const cuenta = JSON.stringify({
  type: 'service_account',
  client_email: 'costos@proyecto-prueba.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
});

describe('armadorDeLectores', () => {
  const armar = armadorDeLectores();

  it('arma el lector de cada proveedor con su credencial', () => {
    expect(armar('OPENAI', { texto: 'clave-admin-de-prueba', tabla: null })).toBeTypeOf('function');
    expect(armar('ANTHROPIC', { texto: 'clave-admin-de-prueba', tabla: null })).toBeTypeOf(
      'function',
    );
    expect(armar('GOOGLE', { texto: cuenta, tabla: TABLA })).toBeTypeOf('function');
  });

  it('Google sin tabla válida o con una cuenta rota: error con nombre y sin el contenido', () => {
    expect(() => armar('GOOGLE', { texto: cuenta, tabla: 'otra.cosa' })).toThrow(
      expect.objectContaining({ name: 'TablaInvalida' }) as Error,
    );
    let error: unknown;
    try {
      armar('GOOGLE', { texto: '{"type":"service_account","private_key":"secreto', tabla: TABLA });
    } catch (e) {
      error = e;
    }
    expect(error).toMatchObject({ name: 'CuentaInvalida' });
    expect(String((error as Error).message)).not.toContain('secreto');
  });
});
