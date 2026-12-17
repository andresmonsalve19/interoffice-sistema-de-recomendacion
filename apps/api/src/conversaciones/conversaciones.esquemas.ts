import { EstadoConversacion, EstadoVenta, MotivoPerdida, ValorFeedback } from '@interoffice/db';
import { z } from 'zod';
import { texto, uuid } from '../comun/esquemas.js';
import { booleanoQuery, camposPaginacion } from '../comun/paginacion.js';
import { DESFASE_COLOMBIA_MS } from '../gasto/periodos.js';

/** Un día (`AAAA-MM-DD`) en la hora de Colombia, que es fija (UTC−5, sin horario de verano). */
const dia = z.iso.date();

/** La venta que aún nadie marcó (`Quote.ventaEstado` nulo). */
export const SIN_MARCAR = 'SIN_MARCAR';

/** El número de una lista de precios (`PriceList.numero`, un `SmallInt`). */
const numeroLista = z.coerce.number().int().min(1).max(32_767);

export interface RangoFechas {
  gte?: Date;
  lt?: Date;
}

/**
 * Los días `desde` y `hasta` (los dos incluidos, en la hora de Colombia) como un rango de
 * instantes para Prisma: de las 12 a. m. de `desde` a las 12 a. m. del día siguiente a `hasta`.
 */
export function rangoDias(desde: string | undefined, hasta: string | undefined): RangoFechas {
  const rango: RangoFechas = {};
  if (desde) rango.gte = new Date(Date.parse(`${desde}T00:00:00Z`) + DESFASE_COLOMBIA_MS);
  if (hasta) {
    rango.lt = new Date(Date.parse(`${hasta}T00:00:00Z`) + DESFASE_COLOMBIA_MS + 86_400_000);
  }
  return rango;
}

/** `hasta` no puede ser anterior a `desde` (el error va en `hasta`). */
function fechasEnOrden(valor: { desde?: string | undefined; hasta?: string | undefined }) {
  return !valor.desde || !valor.hasta || valor.desde <= valor.hasta;
}
const fechasDesordenadas = {
  message: 'La fecha final es anterior a la inicial.',
  path: ['hasta'],
};

const camposFechas = { desde: dia.optional(), hasta: dia.optional() };

/**
 * Filtros del listado de conversaciones (tarea 4.6, RF-A9). Estrictos: un parámetro desconocido
 * o repetido es un 400. No hay búsqueda en el texto de los mensajes: lo escribe el cliente y
 * puede traer datos personales; se llega a una conversación por su cliente, su fecha o su id.
 */
export const esquemaFiltroConversaciones = z
  .strictObject({
    ...camposPaginacion,
    ...camposFechas,
    estado: z.enum(EstadoConversacion).optional(),
    lista: numeroLista.optional(),
    /** Solo las que tienen al menos una calificación de ese valor. */
    retro: z.enum(ValorFeedback).optional(),
    clienteId: uuid().optional(),
  })
  .refine(fechasEnOrden, fechasDesordenadas);

export const esquemaFiltroCotizaciones = z
  .strictObject({
    ...camposPaginacion,
    ...camposFechas,
    /** El consecutivo visible de la cotización, exacto. */
    numero: z.coerce.number().int().min(1).max(2_147_483_647).optional(),
    lista: numeroLista.optional(),
    clienteId: uuid().optional(),
    conversacionId: uuid().optional(),
    /** La venta: un estado o `SIN_MARCAR` (docs/11 etapa 6). */
    venta: z.enum([...Object.values(EstadoVenta), SIN_MARCAR]).optional(),
  })
  .refine(fechasEnOrden, fechasDesordenadas);

/** Largo máximo de la nota del motivo «Otro» (igual que el CHECK de `Quote.ventaNota`). */
export const MAX_NOTA_VENTA = 200;

/**
 * `PUT admin-api/cotizaciones/:id/venta`. El motivo va solo con «perdida» y la nota solo con el
 * motivo «otro» (y entonces es obligatoria). `SIN_MARCAR` la deja como al principio.
 */
export const esquemaVenta = z
  .strictObject({
    estado: z.enum([...Object.values(EstadoVenta), SIN_MARCAR]),
    motivo: z.enum(MotivoPerdida).optional(),
    // Como los demás textos del panel: espacios normalizados y sin caracteres invisibles ni de
    // control (un NUL daría un 500 en PostgreSQL; un U+202E mostraría otra cosa).
    nota: texto(MAX_NOTA_VENTA).optional(),
  })
  .refine((v) => (v.estado === 'PERDIDA') === (v.motivo !== undefined), {
    message: 'Elija el motivo solo cuando la venta se perdió.',
    path: ['motivo'],
  })
  .refine((v) => (v.motivo === 'OTRO') === (v.nota !== undefined), {
    message: 'Escriba una nota corta solo con el motivo «Otro».',
    path: ['nota'],
  });

export type CuerpoVenta = z.output<typeof esquemaVenta>;

export const esquemaFiltroRetroalimentacion = z
  .strictObject({
    ...camposPaginacion,
    ...camposFechas,
    valor: z.enum(ValorFeedback).optional(),
    conComentario: booleanoQuery.optional(),
  })
  .refine(fechasEnOrden, fechasDesordenadas);

export type FiltroConversaciones = z.output<typeof esquemaFiltroConversaciones>;
export type FiltroCotizaciones = z.output<typeof esquemaFiltroCotizaciones>;
export type FiltroRetroalimentacion = z.output<typeof esquemaFiltroRetroalimentacion>;
