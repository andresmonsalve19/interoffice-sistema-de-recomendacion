import { describe, expect, it } from 'vitest';
import {
  explicacionModo,
  nombreParaSubir,
  pideReautenticacion,
  problemaArchivo,
  resumenCorto,
  textoFila,
  textoValor,
  TOPE_ARCHIVO,
  venceEn,
} from './importaciones';

const resumen = { filas: 10, nuevos: 2, modificados: 1, sinCambios: 7, quitados: 0 };

describe('pideReautenticacion', () => {
  it('solo el stock en modo agregar se aplica sin reautenticación', () => {
    expect(pideReautenticacion('STOCK', 'UPSERT')).toBe(false);
    expect(pideReautenticacion('STOCK', 'REEMPLAZO')).toBe(true);
    expect(pideReautenticacion('CLIENTES', 'UPSERT')).toBe(true);
    expect(pideReautenticacion('LISTA', 'UPSERT')).toBe(true);
  });
});

describe('explicacionModo', () => {
  it('dice qué se quita en un reemplazo según el tipo', () => {
    expect(explicacionModo('CLIENTES', 'REEMPLAZO')).toMatch(/desactiva los clientes/);
    expect(explicacionModo('LISTA', 'REEMPLAZO')).toMatch(/quita de la lista los precios/);
    expect(explicacionModo('LISTA', 'UPSERT')).toMatch(/queda igual/);
  });
});

describe('problemaArchivo', () => {
  it('pide un .xlsx con datos y dentro del tope', () => {
    expect(problemaArchivo(null)).toBe('Elija el archivo.');
    expect(problemaArchivo({ name: 'datos.csv', size: 10 })).toMatch(/\.xlsx/);
    expect(problemaArchivo({ name: 'datos.xlsx', size: 0 })).toMatch(/vacío/);
    expect(problemaArchivo({ name: 'datos.XLSX', size: TOPE_ARCHIVO + 1 })).toMatch(/10 MB/);
    expect(problemaArchivo({ name: 'datos.XLSX', size: TOPE_ARCHIVO })).toBeNull();
  });
});

describe('nombreParaSubir', () => {
  it('quita la ruta y recorta el largo', () => {
    expect(nombreParaSubir('C:\\fakepath\\lista 1.xlsx')).toBe('lista 1.xlsx');
    expect(nombreParaSubir('a/b/c.xlsx')).toBe('c.xlsx');
    expect(nombreParaSubir('   ')).toBe('archivo.xlsx');
    expect(nombreParaSubir(`${'x'.repeat(300)}.xlsx`)).toHaveLength(200);
  });
});

describe('venceEn', () => {
  it('suma 24 horas a la fecha en que quedó lista', () => {
    expect(venceEn('2026-01-01T10:00:00.000Z').toISOString()).toBe('2026-01-02T10:00:00.000Z');
  });
});

describe('resumenCorto', () => {
  it('muestra los errores primero', () => {
    expect(resumenCorto(null, 1)).toBe('1 error');
    expect(resumenCorto(resumen, 3)).toBe('3 errores');
    expect(resumenCorto(null, 1001)).toBe('Más de 1.000 errores');
  });

  it('muestra lo que cambia o que no cambia nada', () => {
    expect(resumenCorto(resumen, 0)).toBe('2 nuevos · 1 modificado');
    expect(resumenCorto({ ...resumen, nuevos: 0, modificados: 0 }, 0)).toBe('Sin cambios');
    expect(resumenCorto(null, 0)).toBeNull();
  });
});

describe('textoValor', () => {
  it('lee cada valor según su campo', () => {
    expect(textoValor('precio', 125000)).toMatch(/125\.000/);
    expect(textoValor('lista', 2)).toBe('Lista 2');
    expect(textoValor('stock', 1500)).toBe('1.500');
    expect(textoValor('activo', false)).toBe('No');
    expect(textoValor('tipo', 'EMPRESA')).toBe('Empresa');
    expect(textoValor('estado', 'AGOTADO')).toBe('Agotado');
    expect(textoValor('notaStock', null)).toBe('vacío');
    expect(textoValor('notaStock', 'Llega en marzo')).toBe('Llega en marzo');
  });
});

describe('textoFila', () => {
  it('nombra la fila o lo que no está en el archivo', () => {
    expect(textoFila(12)).toBe('Fila 12');
    expect(textoFila(null)).toBe('Fuera del archivo');
  });
});
