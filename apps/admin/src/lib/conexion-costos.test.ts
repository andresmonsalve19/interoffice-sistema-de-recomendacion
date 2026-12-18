import { describe, expect, it } from 'vitest';
import { GUIAS, problemaRapido, textoDelError } from './conexion-costos';
import { PROVEEDORES } from './ia';

describe('guía para conectar el gasto real', () => {
  it('cada proveedor tiene su guía, con enlaces https', () => {
    for (const p of PROVEEDORES) {
      expect(GUIAS[p].pasos.length).toBeGreaterThan(2);
      for (const paso of GUIAS[p].pasos) {
        if (paso.enlace) expect(paso.enlace.url).toMatch(/^https:\/\//);
      }
    }
  });

  it('avisa antes de enviar la clave normal de la API', () => {
    expect(problemaRapido('OPENAI', 'sk-proj-abc', '')).toMatch(/sk-admin-$/);
    expect(problemaRapido('OPENAI', ' sk-admin-abc ', '')).toBeNull();
    expect(problemaRapido('ANTHROPIC', 'sk-ant-api03-abc', '')).toMatch(/sk-ant-admin$/);
    expect(problemaRapido('GOOGLE', '{"type":"service_account"}', '')).toMatch(/tabla/);
    expect(problemaRapido('GOOGLE', '', 'x')).toMatch(/archivo/);
  });

  it('explica los errores de la lectura', () => {
    expect(textoDelError('HTTP_401')).toMatch(/rechazó la clave/);
    expect(textoDelError('HTTP_503')).toMatch(/falla/);
    expect(textoDelError('CredencialIlegible')).toMatch(/Péguela de nuevo/);
    expect(textoDelError('Otro')).toContain('(Otro)');
  });
});
