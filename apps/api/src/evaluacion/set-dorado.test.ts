import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalizar } from './calificar.js';
import { huellaSetDorado, SET_DORADO, VERSION_SET_DORADO } from './set-dorado.js';

/**
 * Integridad del set dorado (tarea 7.2, ADR-026), sin llamar a ningún modelo: corre en el CI de
 * cada push. La corrida con el modelo es el flujo `evaluaciones.yml`.
 */

/** CSV con comillas dobles (RFC 4180), como los de context/data. */
function leerCsv(texto: string): Record<string, string>[] {
  const filas: string[][] = [];
  let fila: string[] = [];
  let celda = '';
  let comillas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (comillas) {
      if (c === '"' && texto[i + 1] === '"') {
        celda += '"';
        i++;
      } else if (c === '"') comillas = false;
      else celda += c;
    } else if (c === '"') comillas = true;
    else if (c === ',') {
      fila.push(celda);
      celda = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      fila.push(celda);
      filas.push(fila);
      fila = [];
      celda = '';
    } else celda += c;
  }
  if (celda !== '' || fila.length > 0) filas.push([...fila, celda]);
  const [encabezado = [], ...resto] = filas.filter((f) => f.some((x) => x !== ''));
  return resto.map((f) => Object.fromEntries(encabezado.map((col, j) => [col, f[j] ?? ''])));
}

/**
 * Las referencias del catálogo de prueba y los nombres de sus paquetes, armados como el seed:
 * las referencias de sus filas unidas con « + » (packages/db/semilla/transformar.ts).
 */
function catalogoDePrueba(): Set<string> {
  const ruta = new URL('../../../../context/data/listas-precios.csv', import.meta.url);
  const filas = leerCsv(readFileSync(ruta, 'utf8').replace(/^\uFEFF/, ''));
  const nombres = new Set<string>();
  const paquetes = new Map<string, string[]>();
  for (const f of filas) {
    const referencia = (f['referencia'] ?? '').trim();
    if (referencia === '') continue;
    nombres.add(referencia);
    const paquete = (f['paquete_precio'] ?? '').trim();
    if (paquete !== '') paquetes.set(paquete, [...(paquetes.get(paquete) ?? []), referencia]);
  }
  for (const referencias of paquetes.values()) nombres.add(referencias.join(' + '));
  return nombres;
}

describe('set dorado v2', () => {
  const catalogo = catalogoDePrueba();
  const normalizados = new Set([...catalogo].map(normalizar));

  it('tiene al menos 60 casos con ids únicos, al menos un turno y los dos tipos de cliente', () => {
    expect(SET_DORADO.length).toBeGreaterThanOrEqual(60);
    expect(new Set(SET_DORADO.map((c) => c.id)).size).toBe(SET_DORADO.length);
    expect(SET_DORADO.every((c) => /^D\d{2,3}$/.test(c.id))).toBe(true);
    expect(SET_DORADO.every((c) => c.turnos.length > 0 && c.titulo.trim() !== '')).toBe(true);
    expect(SET_DORADO.some((c) => c.lista === 2)).toBe(true);
    expect(SET_DORADO.some((c) => c.lista === 1)).toBe(true);
  });

  it('todos los patrones compilan, como los compila el calificador', () => {
    for (const c of SET_DORADO) {
      for (const p of c.esperado.prohibido ?? []) {
        // El calificador pasa el patrón a minúsculas: un \D o un \S cambiarían de sentido.
        expect(p, `${c.id}: ${p}`).not.toMatch(/\\[A-Z]/);
        expect(() => new RegExp(normalizar(p), 'i')).not.toThrow();
      }
      if (typeof c.esperado.carrito === 'object') {
        for (const l of c.esperado.carrito) {
          if ('patron' in l) expect(() => new RegExp(l.patron, 'i')).not.toThrow();
        }
      }
    }
  });

  it('cada línea esperada del carrito existe en el catálogo de prueba', () => {
    const faltan: string[] = [];
    for (const c of SET_DORADO) {
      if (typeof c.esperado.carrito !== 'object') continue;
      for (const l of c.esperado.carrito) {
        expect(Number.isInteger(l.cantidad) && l.cantidad > 0).toBe(true);
        const existe =
          'referencia' in l
            ? normalizados.has(normalizar(l.referencia))
            : [...catalogo].some((nombre) => new RegExp(l.patron, 'i').test(nombre));
        if (!existe) faltan.push(`${c.id}: ${'referencia' in l ? l.referencia : l.patron}`);
      }
    }
    expect(faltan).toEqual([]);
  });

  it('la huella corresponde a la versión: cambiar un caso exige subir VERSION_SET_DORADO', () => {
    // Si esta prueba falla porque cambió un caso, suba VERSION_SET_DORADO y ponga aquí la
    // huella nueva (ADR-026): las corridas de versiones distintas no se comparan.
    expect({ version: VERSION_SET_DORADO, huella: huellaSetDorado() }).toEqual({
      version: 2,
      huella: '331febb4bda7994490839999b64296f81044125ea1005fa0e010c0945ac16b0e',
    });
  });
});
