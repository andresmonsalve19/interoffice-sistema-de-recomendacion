import { TipoCliente, TipoDocumento } from '@interoffice/db';
import {
  calcularDvNit,
  esCorreoValido,
  LARGO_MAXIMO_CORREO,
  normalizarCorreo,
  normalizarDocumento,
} from '@interoffice/shared';
import { z } from 'zod';
import { conAlgunCampo, texto } from '../comun/esquemas.js';
import { booleanoQuery, camposPaginacion, textoBusqueda } from '../comun/paginacion.js';

/**
 * Las mismas reglas que la importación de clientes (`@interoffice/importacion`, tarea 2.4) y el
 * registro del cliente (3.6): documento sin separadores ni ceros a la izquierda, DV del NIT con
 * el algoritmo de la DIAN (context/12 B11), EMPRESA solo con NIT (B12) y correo ASCII en
 * minúsculas. Los mensajes nunca repiten el documento, el nombre ni el correo.
 */
const documento = z
  .string()
  .max(40)
  .transform((valor, ctx) => {
    const limpio = normalizarDocumento(valor);
    if (!limpio) {
      ctx.addIssue({
        code: 'custom',
        message: 'Debe tener de 1 a 15 dígitos, sin letras ni guiones.',
      });
      return z.NEVER;
    }
    return limpio;
  });

const correo = z
  .string()
  .max(LARGO_MAXIMO_CORREO + 20)
  .transform((valor, ctx) => {
    const limpio = normalizarCorreo(valor);
    if (!esCorreoValido(limpio)) {
      ctx.addIssue({ code: 'custom', message: 'El correo no es válido.' });
      return z.NEVER;
    }
    return limpio;
  });

/** Sin caracteres invisibles (de control o de formato), como en la importación. */
const nombre = texto(200).refine((valor) => !/[\p{Cc}\p{Cf}]/u.test(valor), {
  message: 'Tiene caracteres invisibles; escríbalo de nuevo.',
});

const dv = z.number().int().min(0).max(9).nullable();

export interface IdentidadCliente {
  tipo: TipoCliente;
  tipoDoc: TipoDocumento;
  documento: string;
  dv: number | null;
}

/** Tipo, tipo de documento y DV coherentes (se revisa también al editar, sobre el resultado). */
export function problemasDeIdentidad(
  cliente: IdentidadCliente,
): { campo: string; mensaje: string }[] {
  const problemas: { campo: string; mensaje: string }[] = [];
  if (cliente.tipo === 'EMPRESA' && cliente.tipoDoc !== 'NIT') {
    problemas.push({ campo: 'tipoDoc', mensaje: 'Una empresa se identifica con NIT.' });
  }
  if (cliente.tipoDoc === 'NIT') {
    if (cliente.dv === null) problemas.push({ campo: 'dv', mensaje: 'Falta el DV del NIT.' });
    else if (calcularDvNit(cliente.documento) !== cliente.dv) {
      problemas.push({
        campo: 'dv',
        mensaje: 'El DV no corresponde al NIT: revise el número o el DV.',
      });
    }
  } else if (cliente.dv !== null) {
    problemas.push({ campo: 'dv', mensaje: 'El DV solo aplica al NIT.' });
  }
  return problemas;
}

const campos = {
  tipo: z.enum(TipoCliente),
  tipoDoc: z.enum(TipoDocumento),
  documento,
  dv,
  nombre,
  correo,
  listaId: z.uuid(),
  activo: z.boolean(),
};

export const esquemaClienteNuevo = z
  .strictObject({ ...campos, dv: dv.default(null), activo: campos.activo.default(true) })
  .superRefine((valor, ctx) => {
    for (const { campo, mensaje } of problemasDeIdentidad(valor)) {
      ctx.addIssue({ code: 'custom', path: [campo], message: mensaje });
    }
  });

export const esquemaClienteEdicion = conAlgunCampo(
  z.strictObject({
    tipo: campos.tipo.optional(),
    tipoDoc: campos.tipoDoc.optional(),
    documento: campos.documento.optional(),
    dv: campos.dv.optional(),
    nombre: campos.nombre.optional(),
    correo: campos.correo.optional(),
    listaId: campos.listaId.optional(),
    activo: campos.activo.optional(),
  }),
);

export const esquemaFiltroClientes = z.strictObject({
  ...camposPaginacion,
  /** Busca en el nombre y el correo; un número busca también el documento exacto. */
  q: textoBusqueda,
  listaId: z.uuid().optional(),
  tipo: z.enum(TipoCliente).optional(),
  activo: booleanoQuery.optional(),
  esPrueba: booleanoQuery.optional(),
});

export type ClienteNuevo = z.output<typeof esquemaClienteNuevo>;
export type ClienteEdicion = z.output<typeof esquemaClienteEdicion>;
export type FiltroClientes = z.output<typeof esquemaFiltroClientes>;
