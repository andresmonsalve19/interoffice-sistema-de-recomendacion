import { describe, expect, it } from 'vitest';
import { listasACsv, type FilaListas } from './combinar.js';

const fila = (cambios: Partial<FilaListas>): FilaListas => ({
  fila: 5,
  seccion: 'SILLAS DE EJEMPLO',
  grupo: 'GRUPO',
  codigo: '000-0000-000001',
  referencia: 'SILLA EJEMPLO',
  descripcion: 'SILLA DE EJEMPLO',
  precioLista1: 100000,
  precioLista2: 90000,
  paquete: null,
  ...cambios,
});

/** La línea de datos (sin el encabezado ni el salto final). */
const linea = (cambios: Partial<FilaListas>) => listasACsv([fila(cambios)]).split('\n')[1];

describe('listasACsv', () => {
  it('escribe el encabezado y una línea por fila', () => {
    expect(listasACsv([fila({})])).toBe(
      'fila_excel,seccion,grupo,codigo,referencia,descripcion,precio_lista_1,precio_lista_2,paquete_precio\n' +
        '5,SILLAS DE EJEMPLO,GRUPO,000-0000-000001,SILLA EJEMPLO,SILLA DE EJEMPLO,100000,90000,\n',
    );
  });

  it('cita las comas y las comillas', () => {
    expect(linea({ descripcion: 'BASE "NEGRA", NYLON' })).toContain(',"BASE ""NEGRA"", NYLON",');
  });

  it('cita el punto y coma, el separador de Excel en Colombia (auditoría de la 2.7)', () => {
    expect(linea({ descripcion: 'SILLA;=HYPERLINK("http://x";"clic")' })).toContain(
      ',"SILLA;=HYPERLINK(""http://x"";""clic"")",',
    );
  });

  it('antepone un apóstrofo a lo que se abriría como fórmula', () => {
    for (const formula of ['=1+1', '+57', '-5', '@SUMA(A1)', ' =1']) {
      expect(linea({ descripcion: formula }), formula).toContain(`,'`);
    }
    expect(linea({ precioLista1: -5 })).not.toContain(`'`);
  });

  it('no deja caracteres de control ni de formato en la salida (tarea 2.7)', () => {
    const csv = listasACsv([
      fila({
        referencia: 'SILLA\u001b[2J\u001b]52;c;SGFjaw==\u0007',
        descripcion: 'LINEA 1\nLINEA 2\r\tFIN\u202eOCULTO\u2028',
      }),
    ]);
    const [, datos] = csv.split('\n');
    expect(datos).not.toMatch(/[\p{Cc}\p{Cf}\u2028\u2029]/u);
    // Los espacios (salto, retorno, tabulador) quedan como espacio, igual que en la BD.
    expect(datos).toContain(',LINEA 1 LINEA 2  FIN\uFFFDOCULTO ,');
    expect(datos).toContain(',"SILLA\uFFFD[2J\uFFFD]52;c;SGFjaw==\uFFFD",');
    expect(csv.split('\n')).toHaveLength(3);
  });
});
