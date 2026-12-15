import { describe, expect, it } from 'vitest';
import { lineasDePoliticas } from './propuestas.service.js';

describe('lineasDePoliticas', () => {
  it('marca solo las líneas agregadas que hablan de lo que cuidan las reglas', () => {
    const diff = [
      '@@ -1,3 +1,5 @@',
      ' Prompt de prueba.',
      '-Antes hablaba de la garantía.',
      '+Si le preguntan por la garantía, cite la política con su herramienta.',
      '+Responda con calma y de usted.',
      '+Los despachos salen al otro día.',
      ' La garantía se consulta con su herramienta.',
    ].join('\n');
    // Lo quitado y el contexto no se resaltan, aunque hablen de la garantía.
    expect(lineasDePoliticas(diff)).toEqual([3, 5]);
    expect(lineasDePoliticas('')).toEqual([]);
  });
});
