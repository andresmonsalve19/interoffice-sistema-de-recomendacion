import { describe, expect, it } from 'vitest';
import { ErrorPanel, REAUTENTICACION_CANCELADA } from './api';
import {
  aliasDe,
  conIva,
  documentoCompleto,
  enteroDe,
  fechaLarga,
  LARGO_MAXIMO_NOTA_STOCK,
  PRECIO_MAXIMO,
  pesos,
  problemaInventario,
  problemaPrecio,
  STOCK_MAXIMO,
} from './catalogo';
import { erroresPorCampo, resultadoDeError } from './errores';
import { consulta, esUuid, hayFiltros, leerFiltros, leerPagina, totalPaginas } from './filtros';

const ID = '0b6f1a52-6a43-4c8e-9a4e-2f1d6c3b7a10';

describe('topes', () => {
  it('son los mismos de @interoffice/shared', async () => {
    // El panel no depende de @interoffice/shared y su imagen no lo trae (turbo prune): la ruta va
    // en una variable para que `next build` no intente resolverla; solo la prueba la carga.
    const ruta = new URL('../../../../packages/shared/src/catalogo.ts', import.meta.url).href;
    const compartido = (await import(/* @vite-ignore */ ruta)) as Record<string, number>;
    expect(PRECIO_MAXIMO).toBe(compartido['PRECIO_MAXIMO']);
    expect(STOCK_MAXIMO).toBe(compartido['STOCK_MAXIMO']);
    expect(LARGO_MAXIMO_NOTA_STOCK).toBe(compartido['LARGO_MAXIMO_NOTA_STOCK']);
  });
});

describe('enteroDe', () => {
  it('acepta separadores de miles', () => {
    expect(enteroDe('1.250.000')).toBe(1_250_000);
    expect(enteroDe(' 1 250 000 ')).toBe(1_250_000);
    expect(enteroDe('1 250')).toBe(1250);
    expect(enteroDe('0')).toBe(0);
  });

  it('rechaza decimales, signos, letras y vacío', () => {
    for (const texto of ['', '  ', '12,5', '-3', '+3', '1e3', 'abc', '12a', '1234567890123456']) {
      expect(enteroDe(texto)).toBeNull();
    }
  });

  it('rechaza puntos que no separan miles: no multiplica el valor', () => {
    for (const texto of [
      '450000.00',
      '12.5',
      '1.5',
      '1.25.000',
      '1.250 000',
      '.250',
      '1.',
      '1..250',
    ]) {
      expect(enteroDe(texto)).toBeNull();
    }
    expect(enteroDe('450.000')).toBe(450_000);
  });
});

describe('problemaInventario', () => {
  it('sigue las reglas de cada estado', () => {
    expect(problemaInventario('NO_APLICA', null)).toBeNull();
    expect(problemaInventario('NO_APLICA', 0)).not.toBeNull();
    expect(problemaInventario('DISPONIBLE', 5)).toBeNull();
    expect(problemaInventario('DISPONIBLE', 0)).not.toBeNull();
    expect(problemaInventario('DISPONIBLE', null)).not.toBeNull();
    expect(problemaInventario('AGOTADO', 0)).toBeNull();
    expect(problemaInventario('AGOTADO', 3)).not.toBeNull();
    expect(problemaInventario('DISPONIBLE', STOCK_MAXIMO)).toBeNull();
    expect(problemaInventario('DISPONIBLE', STOCK_MAXIMO + 1)).not.toBeNull();
  });
});

describe('problemaPrecio', () => {
  it('pide un entero de 1 al tope', () => {
    expect(problemaPrecio(null)).not.toBeNull();
    expect(problemaPrecio(0)).not.toBeNull();
    expect(problemaPrecio(1)).toBeNull();
    expect(problemaPrecio(PRECIO_MAXIMO)).toBeNull();
    expect(problemaPrecio(PRECIO_MAXIMO + 1)).not.toBeNull();
  });
});

describe('documentoCompleto', () => {
  it('pone el DV solo cuando lo hay', () => {
    expect(documentoCompleto({ tipoDoc: 'NIT', documento: '900123456', dv: 7 })).toBe(
      'NIT 900123456-7',
    );
    expect(documentoCompleto({ tipoDoc: 'CC', documento: '1234567', dv: null })).toBe('CC 1234567');
  });
});

describe('filtros de la dirección', () => {
  const definicion = { q: 'texto', listaId: 'uuid', tipo: ['A', 'B'] } as const;

  it('ignora lo que no tiene la forma', () => {
    const parametros = new URLSearchParams({ q: ' silla ', listaId: 'x', tipo: 'C' });
    expect(leerFiltros(parametros, definicion)).toEqual({ q: 'silla', listaId: '', tipo: '' });
    const largo = new URLSearchParams({ q: 'a'.repeat(101), listaId: ID, tipo: 'B' });
    expect(leerFiltros(largo, definicion)).toEqual({ q: '', listaId: ID, tipo: 'B' });
  });

  it('la página es un entero de 1 a 10 000', () => {
    expect(leerPagina(new URLSearchParams())).toBe(1);
    expect(leerPagina(new URLSearchParams({ pagina: '3' }))).toBe(3);
    for (const valor of ['0', '-1', '2.5', 'x', '10001', '999999']) {
      expect(leerPagina(new URLSearchParams({ pagina: valor }))).toBe(1);
    }
  });

  it('consulta omite vacíos y la página 1', () => {
    expect(consulta({ q: '', pagina: 1 })).toBe('');
    expect(consulta({ q: 'silla roja', tipo: null, pagina: 2 })).toBe('?q=silla+roja&pagina=2');
  });

  it('hayFiltros, totalPaginas y esUuid', () => {
    expect(hayFiltros({ q: '', tipo: '' })).toBe(false);
    expect(hayFiltros({ q: 'x' })).toBe(true);
    expect(totalPaginas(0, 50)).toBe(1);
    expect(totalPaginas(101, 50)).toBe(3);
    expect(esUuid(ID)).toBe(true);
    expect(esUuid('nuevo')).toBe(false);
    expect(esUuid(undefined)).toBe(false);
  });
});

describe('errores', () => {
  it('toma el primer mensaje de cada campo', () => {
    const error = new ErrorPanel(400, 'entrada_invalida', 'Revise.', [
      { campo: 'dv', mensaje: 'Falta el DV.' },
      { campo: 'dv', mensaje: 'Otro.' },
      { campo: 'precios.0', mensaje: 'Precio.' },
    ]);
    expect(erroresPorCampo(error)).toEqual({ dv: 'Falta el DV.', precios: 'Precio.' });
    expect(erroresPorCampo(new Error('x'))).toEqual({});
  });

  it('la reautenticación cancelada es informativa', () => {
    const cancelada = new ErrorPanel(0, REAUTENTICACION_CANCELADA, 'Se canceló.');
    expect(resultadoDeError(cancelada)).toEqual({ texto: 'Se canceló.', tono: 'info' });
    expect(resultadoDeError(new ErrorPanel(500, 'interno', 'Falló.')).tono).toBe('error');
  });
});

describe('fechaLarga', () => {
  it('da la fecha de Colombia en palabras, aunque en UTC ya sea el día siguiente', () => {
    // 2 de la mañana en UTC del 31 es todavía el 30 a las 9 de la noche en Bogotá.
    expect(fechaLarga('2026-12-31T02:00:00.000Z')).toBe('30 de diciembre de 2026');
    expect(fechaLarga('no es fecha')).toBe('');
  });
});

describe('pesos', () => {
  it('escribe los pesos como el diseño: signo pegado y puntos de mil', () => {
    expect(pesos(410_000)).toBe('$410.000');
    expect(pesos(0)).toBe('$0');
    expect(pesos(-15_000)).toBe('-$15.000');
  });
});

describe('conIva', () => {
  it('suma el 19 % y redondea al peso', () => {
    expect(conIva(410_000)).toBe(487_900);
    expect(conIva(1)).toBe(1);
    expect(conIva(3)).toBe(4);
  });
});

describe('aliasDe', () => {
  it('separa por comas, quita espacios, vacíos y repetidos sin importar mayúsculas', () => {
    expect(aliasDe('Milo gerente,  MILO-GR , ,milo   GERENTE')).toEqual([
      'Milo gerente',
      'MILO-GR',
    ]);
    expect(aliasDe('')).toEqual([]);
  });
});
