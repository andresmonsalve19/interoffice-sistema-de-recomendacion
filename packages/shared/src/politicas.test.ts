import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { citarPolitica, POLITICAS, SUBTEMAS_POLITICA, TEMAS_POLITICA } from './politicas.js';

const RAIZ = fileURLToPath(new URL('../../../', import.meta.url));

/** El bloque ```text de la sección «Texto literal del PDF» del archivo, tal cual. */
function bloqueLiteral(archivo: string): string {
  const contenido = readFileSync(RAIZ + archivo, 'utf8').replace(/\r\n/g, '\n');
  const seccion = contenido.split('## Texto literal del PDF')[1];
  if (!seccion) throw new Error(`${archivo} no tiene la sección «Texto literal del PDF».`);
  const bloque = /```text\n([\s\S]*?)\n```/.exec(seccion)?.[1];
  if (!bloque) throw new Error(`${archivo} no tiene el bloque de texto literal.`);
  return bloque;
}

describe('políticas literales (CLAUDE.md regla 6)', () => {
  it.each(TEMAS_POLITICA)('%s es exactamente el bloque literal de su archivo', (tema) => {
    const politica = POLITICAS[tema];
    const unido = politica.fragmentos.map((f) => f.texto).join('\n');
    expect(unido).toBe(bloqueLiteral(politica.archivo));
  });

  it.each(TEMAS_POLITICA)('%s tiene los subtemas declarados, en orden', (tema) => {
    const subtemas = POLITICAS[tema].fragmentos.map((f) => f.subtema);
    const declarados = SUBTEMAS_POLITICA[tema];
    expect(subtemas).toEqual(declarados.length > 0 ? declarados : [null]);
  });
});

describe('citarPolitica', () => {
  it('sin subtema devuelve el tema entero con su fuente', () => {
    const cita = citarPolitica('GARANTIA');
    expect(cita).toMatchObject({
      tema: 'GARANTIA',
      subtema: null,
      titulo: 'GARANTIA',
      fuente: 'Catálogo de productos (PDF), página 3',
    });
    expect(cita?.texto).toBe(bloqueLiteral('context/05-garantia.md'));
  });

  it('con subtema devuelve solo ese fragmento', () => {
    const cita = citarPolitica('CONDICIONES', 'TIEMPOS_DE_ENTREGA');
    expect(cita?.texto).toBe('TIEMPOS DE ENTREGA: Sujeto a programación de despacho.');
  });

  it('un subtema de otro tema no devuelve nada', () => {
    expect(citarPolitica('ADVERTENCIAS', 'PAGOS')).toBeNull();
  });
});
