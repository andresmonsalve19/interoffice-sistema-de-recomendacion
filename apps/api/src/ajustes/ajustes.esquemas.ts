import { z } from 'zod';
import {
  type AsesorComercial,
  type DefinicionAjuste,
  type DestinosCorreo,
  esNombreAsesor,
  esTelefonoAsesor,
  GRUPOS_AJUSTES,
  type GrupoAjustes,
  LARGO_NOMBRE_ASESOR,
  LARGO_TELEFONO_ASESOR,
  MAX_ASESORES,
  MAX_ASUNTO_CORREO,
  MAX_CUERPO_CORREO,
  MAX_DESTINOS_CORREO,
  normalizarTextoLegal,
  numeroInternacional,
  TEXTOS_LEGALES,
  type TipoTextoLegal,
  valorValido,
} from '@interoffice/shared';
import { campos } from '../clientes/clientes.esquemas.js';
import { texto, textoLargo } from '../comun/esquemas.js';

/** El esquema de un valor según su definición: los mismos topes que `valorValido`. */
function esquemaDe(definicion: Exclude<DefinicionAjuste, { tipo: 'asesores' }>) {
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

/** Un grupo entero: todas sus claves y ninguna otra. Los asesores se guardan aparte. */
export function esquemaGrupo(grupo: GrupoAjustes) {
  const definiciones = GRUPOS_AJUSTES[grupo] as Record<string, DefinicionAjuste>;
  return z.strictObject(
    Object.fromEntries(
      Object.entries(definiciones).flatMap(([clave, d]) =>
        d.tipo === 'asesores' ? [] : [[clave, esquemaDe(d)] as const],
      ),
    ),
  );
}

const asesor = z.strictObject({
  /** `null`: uno de los teléfonos de siempre, que aún no tiene nombre. */
  nombre: z.union([
    z.null(),
    texto(LARGO_NOMBRE_ASESOR).refine(esNombreAsesor, {
      message: 'Escriba el nombre solo con letras, espacios, puntos y guiones.',
    }),
  ]),
  telefono: texto(LARGO_TELEFONO_ASESOR).refine(esTelefonoAsesor, {
    message: 'Escriba un celular de 10 dígitos, como 300 123 45 67.',
  }),
});

/** La lista de asesores comerciales y la que se editó (ADR-051). */
export const esquemaAsesores = z.strictObject({
  asesores: z
    .array(asesor)
    .min(1, 'Deje al menos un asesor: los clientes necesitan a quién escribirle.')
    .max(MAX_ASESORES, `Puede tener hasta ${MAX_ASESORES} asesores.`)
    .superRefine((asesores: AsesorComercial[], ctx) => {
      const vistos = new Set<string>();
      asesores.forEach(({ telefono }, i) => {
        const numero = numeroInternacional(telefono);
        if (vistos.has(numero)) {
          ctx.addIssue({
            code: 'custom',
            path: [i, 'telefono'],
            message: 'Otro asesor ya tiene ese teléfono.',
          });
        }
        vistos.add(numero);
      });
    }),
  vista: z.array(z.strictObject({ nombre: z.string().nullable(), telefono: z.string() })).max(100),
});

/** Un texto legal nuevo y la versión que se editó. */
export function esquemaTextoLegal(tipo: TipoTextoLegal) {
  const { min, max } = TEXTOS_LEGALES[tipo];
  return z.strictObject({
    texto: textoLargo(max)
      .transform(normalizarTextoLegal)
      .refine((t) => t.length >= min, {
        message: `Es muy corto: escriba al menos ${min} caracteres.`,
      }),
    versionVista: z.string().min(1).max(64),
  });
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
