/**
 * La guía «Cómo preparar el archivo» del panel (apps/admin/src/lib/guia-importacion.ts) copia los
 * títulos, las hojas y los nombres de las plantillas: el panel no depende de este paquete. Esta
 * prueba lee ese archivo y falla si se desalinean.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PLANTILLA_LISTA, PLANTILLA_STOCK, plantillaClientes } from './plantillas.js';

const guia = readFileSync(
  fileURLToPath(new URL('../../../../apps/admin/src/lib/guia-importacion.ts', import.meta.url)),
  'utf8',
);

describe('guía del panel', () => {
  it.each([
    ['LISTA', PLANTILLA_LISTA],
    ['STOCK', PLANTILLA_STOCK],
    ['CLIENTES', plantillaClientes()],
  ] as const)(
    '%s: la hoja, el archivo y cada título son los de la plantilla',
    (_tipo, plantilla) => {
      expect(guia).toContain(`hoja: '${plantilla.hoja}'`);
      expect(guia).toContain(`plantilla: '${plantilla.archivo}'`);
      for (const columna of plantilla.columnas) {
        expect(guia).toContain(`titulo: '${columna.titulo}'`);
      }
    },
  );
});
