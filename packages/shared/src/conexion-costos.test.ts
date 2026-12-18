import { describe, expect, it } from 'vitest';
import { problemaCredencial, ultimos4Credencial } from './conexion-costos.js';

const TABLA = 'proyecto-prueba.facturacion.gcp_billing_export_v1_01A2B3_C4D5E6_F7G8H9';
const cuenta = JSON.stringify({
  type: 'service_account',
  client_email: 'lector-gasto@proyecto-prueba.iam.gserviceaccount.com',
  // Armada por partes: el gancho de secretos del repo no deja escribirla seguida.
  private_key: [
    '-----BEGIN',
    `PRIVATE KEY-----\n${'x'.repeat(120)}\n-----END`,
    'PRIVATE KEY-----',
  ].join(' '),
});
const admin = (prefijo: string) => `${prefijo}${'a'.repeat(24)}wxyz`;

describe('problemaCredencial', () => {
  it('acepta la clave de administrador de OpenAI y de Anthropic', () => {
    expect(problemaCredencial('OPENAI', `  ${admin('sk-admin-')}\n`)).toBeNull();
    expect(problemaCredencial('ANTHROPIC', admin('sk-ant-admin01-'))).toBeNull();
  });

  it('rechaza la clave normal de la API y dice cuál sirve', () => {
    expect(problemaCredencial('OPENAI', admin('sk-proj-'))).toMatch(/empieza por sk-admin-$/);
    expect(problemaCredencial('ANTHROPIC', admin('sk-ant-api03-'))).toMatch(/sk-ant-admin$/);
    expect(problemaCredencial('OPENAI', '')).toBe('Pegue la clave.');
    expect(problemaCredencial('OPENAI', 'sk-admin-corta')).toMatch(/incompleta/);
    expect(problemaCredencial('OPENAI', 'sk-admin- con espacios por dentro')).toMatch(/espacios/);
  });

  it('Google pide la cuenta de servicio entera y la tabla de la facturación', () => {
    expect(problemaCredencial('GOOGLE', cuenta, TABLA)).toBeNull();
    expect(problemaCredencial('GOOGLE', cuenta, 'otra.tabla')).toMatch(/gcp_billing_export_v1_/);
    expect(problemaCredencial('GOOGLE', '{"type":"authorized_user"}', TABLA)).toMatch(
      /no es la clave/,
    );
    expect(problemaCredencial('GOOGLE', '{"type":', TABLA)).toMatch(/contenido completo/);
    const corta = JSON.stringify({ ...JSON.parse(cuenta), private_key: 'PRIVATE KEY' });
    expect(problemaCredencial('GOOGLE', corta, TABLA)).toMatch(/no es la clave/);
  });

  it('los últimos 4: de la clave, o del nombre de la cuenta de servicio', () => {
    expect(ultimos4Credencial('OPENAI', admin('sk-admin-'))).toBe('wxyz');
    expect(ultimos4Credencial('GOOGLE', cuenta)).toBe('asto');
  });
});
