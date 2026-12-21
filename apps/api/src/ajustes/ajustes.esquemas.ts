import { z } from 'zod';
import {
  type DefinicionAjuste,
  type DestinosCorreo,
  GRUPOS_AJUSTES,
  type GrupoAjustes,
  MAX_ASUNTO_CORREO,
  MAX_CUERPO_CORREO,
  MAX_DESTINOS_CORREO,
  valorValido,
} from '@interoffice/shared';
import { campos } from '../clientes/clientes.esquemas.js';
import { texto, textoLargo } from '../comun/esquemas.js';

/** El esquema de un valor según su definición: los mismos topes que `valorValido`. */
function esquemaDe(definicion: DefinicionAjuste) {
  switch (definicion.tipo) {
    case 'numero':
      return z
        .number({ error: 'Escriba un número.' })
        .int('Escriba un número entero.')
        .min(definicion.min, `Debe ser ${definicion.min} o más.`)
        .max(definicion.max, `Debe ser ${definicion.max} o menos.`);
    case 'interruptor':
      return z.boolean();
    case 'texto': {
      const lleno = texto(definicion.max).refine((valor) => valorValido(definicion, valor), {
        message: definicion.correo
          ? 'Escriba un correo válido, como nombre@empresa.com.'
          : definicion.telefono
            ? 'Escriba un teléfono: solo números, espacios y guiones.'
            : definicion.variables
              ? `Use solo estas palabras entre llaves: ${definicion.variables.map((v) => `{${v}}`).join(', ')}.`
              : 'Revise este dato.',
      });
      return definicion.opcional
        ? z.union([z.null(), z.literal('').transform(() => null), lleno])
        : lleno;
    }
  }
}

/** Un grupo entero: todas sus claves y ninguna otra. */
export function esquemaGrupo(grupo: GrupoAjustes) {
  const definiciones = GRUPOS_AJUSTES[grupo] as Record<string, DefinicionAjuste>;
  return z.strictObject(
    Object.fromEntries(Object.entries(definiciones).map(([clave, d]) => [clave, esquemaDe(d)])),
  );
}

const listaDeCorreos = z
  .array(campos.correo)
  .max(MAX_DESTINOS_CORREO, `Escriba hasta ${MAX_DESTINOS_CORREO} correos.`);

/** Para, Copia y Copia oculta de un correo (ADR-050): nadie va dos veces. */
export const esquemaDestinos = z
  .strictObject({ para: listaDeCorreos, cc: listaDeCorreos, cco: listaDeCorreos })
  .superRefine((destinos: DestinosCorreo, ctx) => {
    const vistos = new Set<string>();
    for (const campo of ['para', 'cc', 'cco'] as const) {
      for (const correo of destinos[campo]) {
        if (vistos.has(correo)) {
          ctx.addIssue({
            code: 'custom',
            path: [campo],
            message: 'Hay un correo repetido: escríbalo una sola vez.',
          });
          break;
        }
        vistos.add(correo);
      }
    }
  });

export const esquemaCorreo = z.strictObject({
  asuntos: z.array(texto(MAX_ASUNTO_CORREO)).min(1).max(3),
  cuerpo: textoLargo(MAX_CUERPO_CORREO),
});
