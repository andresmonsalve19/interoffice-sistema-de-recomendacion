import { describe, expect, it } from 'vitest';
import {
  explicacionModo,
  nombreParaSubir,
  pideReautenticacion,
  problemaArchivo,
  destinoResultado,
  partirEtiqueta,
  resumenCorto,
  textoResultado,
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
    expect(explicacionModo('CLIENTES', 'REEMPLAZO')).toMatch(/desactiva los activos que no estén/);
    expect(explicacionModo('LISTA', 'REEMPLAZO')).toMatch(/quita de la lista los que no estén/);
    expect(explicacionModo('LISTA', 'UPSERT')).toMatch(/ya deben existir/);
  });

  it('no promete crear productos con el stock y avisa de la reactivación de clientes', () => {
    expect(explicacionModo('STOCK', 'UPSERT')).not.toMatch(/agrega/i);
    expect(explicacionModo('STOCK', 'UPSERT')).toMatch(/ya deben existir/);
    expect(explicacionModo('CLIENTES', 'UPSERT')).toMatch(/se reactiva/);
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

  it('quita caracteres invisibles y no parte un emoji', () => {
    expect(nombreParaSubir('precios\u202Exslx.exe')).toBe('preciosxslx.exe');
    expect(nombreParaSubir('lista\u200B 1.xlsx')).toBe('lista 1.xlsx');
    expect(nombreParaSubir('\u202E')).toBe('archivo.xlsx');
    const largo = nombreParaSubir(`${'x'.repeat(199)}😀😀.xlsx`);
    expect(Array.from(largo)).toHaveLength(200);
    expect(largo.endsWith('😀')).toBe(true);
  });
});

describe('venceEn', () => {
  it('suma 24 horas a la fecha en que quedó lista', () => {
    expect(venceEn('2026-01-01T10:00:00.000Z').toISOString()).toBe('2026-01-02T10:00:00.000Z');
  });
});

describe('resumenCorto', () => {
  it('en la vista previa muestra los errores primero', () => {
    expect(resumenCorto('VISTA_PREVIA', null, 1)).toBe('1 error');
    expect(resumenCorto('VISTA_PREVIA', resumen, 3)).toBe('3 errores');
    expect(resumenCorto('VISTA_PREVIA', null, 1001)).toBe('Más de 1.000 errores');
  });

  it('distingue lo que cambiaría de lo que se aplicó', () => {
    expect(resumenCorto('VISTA_PREVIA', resumen, 0)).toBe('Por aplicar: 3 cambios');
    expect(resumenCorto('COMPLETADA', resumen, 0)).toBe('3 cambios');
    expect(resumenCorto('COMPLETADA', { ...resumen, nuevos: 0 }, 0)).toBe('1 cambio');
    expect(resumenCorto('COMPLETADA', { ...resumen, nuevos: 0, modificados: 0 }, 0)).toBe(
      'Sin cambios',
    );
  });

  it('no muestra cambios de lo que no se aplicó', () => {
    expect(resumenCorto('CANCELADA', resumen, 0)).toBe('Sin aplicar');
    expect(resumenCorto('FALLIDA', resumen, 1)).toBe('Falló: no se aplicó nada');
    expect(resumenCorto('VALIDANDO', null, 0)).toBeNull();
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

describe('textoResultado', () => {
  it('dice cuántos precios cambiaron y que la IA ya cotiza con ellos', () => {
    expect(textoResultado('LISTA', { nuevos: 3, modificados: 12, quitados: 0 }, 2)).toBe(
      '15 precios de la lista 2 cambiaron. La IA ya cotiza con ellos.',
    );
    expect(textoResultado('LISTA', { nuevos: 0, modificados: 1, quitados: 0 }, 1)).toBe(
      '1 precio de la lista 1 cambió. La IA ya cotiza con él.',
    );
    expect(textoResultado('LISTA', { nuevos: 0, modificados: 0, quitados: 3 }, 2)).toBe(
      '3 precios se quitaron de la lista 2 y ya no se cotizan.',
    );
    expect(textoResultado('LISTA', { nuevos: 1, modificados: 1, quitados: 1 }, 2)).toBe(
      '2 precios de la lista 2 cambiaron. La IA ya cotiza con ellos. 1 precio se quitó y ya no se cotiza.',
    );
    expect(textoResultado('LISTA', { nuevos: 0, modificados: 0, quitados: 0 }, 1)).toBe(
      'No cambió ningún precio de la lista 1.',
    );
  });

  it('el stock y los clientes no hablan de la IA', () => {
    expect(textoResultado('STOCK', { modificados: 38 }, null)).toBe(
      'Cambió el stock de 38 productos.',
    );
    expect(textoResultado('CLIENTES', { nuevos: 2, modificados: 1, quitados: 1 }, null)).toBe(
      '4 clientes: se agregaron, cambiaron o desactivaron.',
    );
  });
});

describe('destinoResultado', () => {
  it('lleva a la lista, a productos o a clientes', () => {
    expect(destinoResultado('LISTA', { id: 'abc', numero: 2 })).toEqual({
      href: '/listas/abc',
      texto: 'Ver la lista 2',
    });
    expect(destinoResultado('STOCK', null).texto).toBe('Ver productos');
    expect(destinoResultado('CLIENTES', null).href).toBe('/clientes');
  });
});

describe('partirEtiqueta', () => {
  it('parte «código · referencia» y deja entero lo que no empieza con un código', () => {
    expect(partirEtiqueta('001-0102-000300 · MILO GR')).toEqual({
      nombre: 'MILO GR',
      codigo: '001-0102-000300',
    });
    expect(partirEtiqueta('PRANNA')).toEqual({ nombre: 'PRANNA', codigo: null });
    expect(partirEtiqueta('Kit · Gerente')).toEqual({ nombre: 'Kit · Gerente', codigo: null });
  });
});
