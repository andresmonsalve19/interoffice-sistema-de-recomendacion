/**
 * La guía «Cómo preparar el archivo» del panel (apps/admin/src/lib/guia-importacion.ts) copia los
 * títulos, las hojas y los nombres de las plantillas: el panel no depende de este paquete. Esta
 * prueba importa la guía y falla si, para cualquier tipo, se desalinean.
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PLANTILLA_LISTA,
  PLANTILLA_STOCK,
  plantillaClientes,
  type Plantilla,
} from './plantillas.js';

interface GuiaDelPanel {
  hoja: string;
  plantilla: string;
  columnas: readonly { titulo: string }[];
}

// Ruta armada en ejecución: `tsc` no sale de `src` (rootDir); vitest importa el .ts del panel.
const ruta = pathToFileURL(
  fileURLToPath(new URL('../../../../apps/admin/src/lib/guia-importacion.ts', import.meta.url)),
).href;
const { GUIAS } = (await import(/* @vite-ignore */ ruta)) as {
  GUIAS: Record<'LISTA' | 'STOCK' | 'CLIENTES', GuiaDelPanel>;
};

const PLANTILLAS: [keyof typeof GUIAS, Plantilla][] = [
  ['LISTA', PLANTILLA_LISTA],
  ['STOCK', PLANTILLA_STOCK],
  ['CLIENTES', plantillaClientes()],
];

describe('guía del panel', () => {
  it.each(PLANTILLAS)(
    '%s: la hoja, el archivo y las columnas son los de la plantilla',
    (tipo, plantilla) => {
      const guia = GUIAS[tipo];
      expect(guia.hoja).toBe(plantilla.hoja);
      expect(guia.plantilla).toBe(plantilla.archivo);
      expect(guia.columnas.map((columna) => columna.titulo)).toEqual(
        plantilla.columnas.map((columna) => columna.titulo),
      );
    },
  );
});
