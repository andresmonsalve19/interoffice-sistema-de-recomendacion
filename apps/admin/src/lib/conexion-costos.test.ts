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

  it('avisa antes de enviar la clave normal de la API, y en qué campo', () => {
    expect(problemaRapido('OPENAI', 'sk-proj-abc', '')).toEqual({
      campo: 'credencial',
      texto: 'Esa no es una clave de administrador. La que sirve empieza por «sk-admin-».',
    });
    expect(problemaRapido('OPENAI', ' sk-admin-abc ', '')).toBeNull();
    expect(problemaRapido('ANTHROPIC', 'sk-ant-api03-abc', '')?.texto).toMatch(/sk-ant-admin/);
    expect(problemaRapido('GOOGLE', '{"type":"service_account"}', '')?.campo).toBe('tabla');
    expect(problemaRapido('GOOGLE', '', 'x')?.campo).toBe('credencial');
    // Conectado: cambiar solo la tabla.
    expect(problemaRapido('GOOGLE', '', 'x', true)).toBeNull();
  });

  it('explica los errores de la lectura sin mostrar el tipo tal cual', () => {
    expect(textoDelError('HTTP_401')).toMatch(/rechazó la clave/);
    expect(textoDelError('HTTP_503')).toMatch(/falla/);
    expect(textoDelError('CredencialIlegible')).toMatch(/Cree una clave nueva/);
    expect(textoDelError('Visite sitio-falso.com')).toBe(
      'Falló la lectura. Se intenta de nuevo solo; si sigue, revise la clave.',
    );
  });
});
