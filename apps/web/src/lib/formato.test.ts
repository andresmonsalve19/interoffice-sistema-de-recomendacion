import { describe, expect, it } from 'vitest';
import { bloques, fechaLarga, pesos, textoPlano, tramos } from './formato';

describe('pesos', () => {
  it('formatea en pesos colombianos sin centavos', () => {
    expect(pesos(410000)).toBe('$\u00a0410.000');
    expect(pesos(1234567)).toMatch(/1\.234\.567$/);
  });

  it('no deja espacios que partan el signo de la cifra', () => {
    expect(pesos(410000)).not.toMatch(/ /);
  });
});

describe('fechaLarga', () => {
  it('escribe la fecha sin zona horaria', () => {
    expect(fechaLarga('2027-02-01')).toBe('1 de febrero de 2027');
    expect(fechaLarga('otra')).toBe('otra');
  });
});

describe('bloques', () => {
  it('separa párrafos y listas, con negrita', () => {
    expect(
      bloques('Le recomiendo:\n\n- **KAN** para gerencia\n- MILO\n\n1. Uno\n2. Dos\nFin'),
    ).toEqual([
      { tipo: 'parrafo', lineas: [[{ texto: 'Le recomiendo:', negrita: false }]] },
      {
        tipo: 'lista',
        ordenada: false,
        items: [
          [
            { texto: 'KAN', negrita: true },
            { texto: ' para gerencia', negrita: false },
          ],
          [{ texto: 'MILO', negrita: false }],
        ],
      },
      {
        tipo: 'lista',
        ordenada: true,
        items: [[{ texto: 'Uno', negrita: false }], [{ texto: 'Dos', negrita: false }]],
      },
      { tipo: 'parrafo', lineas: [[{ texto: 'Fin', negrita: false }]] },
    ]);
  });

  it('no interpreta enlaces ni HTML y deja los encabezados en negrita', () => {
    expect(tramos('[clic](https://x) <b>y</b>')).toEqual([
      { texto: '[clic](https://x) <b>y</b>', negrita: false },
    ]);
    expect(bloques('## Opciones')).toEqual([
      { tipo: 'parrafo', lineas: [[{ texto: 'Opciones', negrita: true }]] },
    ]);
  });
});

describe('textoPlano', () => {
  it('quita las marcas y separa las líneas con punto', () => {
    expect(textoPlano('**Opciones**\n- Silla A\n- Silla B\n\n¿Le sirve?')).toBe(
      'Opciones. Silla A. Silla B. ¿Le sirve?',
    );
  });

  it('no duplica la puntuación ni deja espacios de sobra', () => {
    expect(textoPlano('Hola:\n\n1. Una.\n2. Otra')).toBe('Hola: Una. Otra');
    expect(textoPlano('   \n')).toBe('');
  });
});
