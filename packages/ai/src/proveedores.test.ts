import { describe, expect, it } from 'vitest';
import { esProveedorIA, PROVEEDORES_IA } from './proveedores.js';

describe('esProveedorIA', () => {
  it.each(PROVEEDORES_IA)('acepta %s', (proveedor) => {
    expect(esProveedorIA(proveedor)).toBe(true);
  });

  it.each(['openai', 'OpenAI', 'mistral', '', 1, null, undefined])('rechaza %j', (valor) => {
    expect(esProveedorIA(valor)).toBe(false);
  });
});
