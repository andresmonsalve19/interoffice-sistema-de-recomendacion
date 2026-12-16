'use client';

import { type EstadoImportacion as Estado, ESTADOS_IMPORTACION } from '../lib/importaciones';
import { Etiqueta } from './tabla';
import { FOCO } from './ui';

/** Un enlace con forma de botón principal (p. ej. «Nueva importación»). */
export const ENLACE_BOTON = `inline-flex min-h-11 items-center justify-center rounded-boton bg-accion px-[18px] text-[15px] font-semibold text-white shadow-boton hover:bg-accion-osc ${FOCO}`;

const TONO_ESTADO = {
  PENDIENTE: 'neutro',
  VALIDANDO: 'neutro',
  VISTA_PREVIA: 'neutro',
  APLICANDO: 'neutro',
  COMPLETADA: 'bien',
  FALLIDA: 'alerta',
  CANCELADA: 'apagado',
} as const satisfies Record<Estado, 'neutro' | 'bien' | 'alerta' | 'apagado'>;

export function EstadoImportacion({ estado }: { estado: Estado }) {
  return <Etiqueta tono={TONO_ESTADO[estado]}>{ESTADOS_IMPORTACION[estado]}</Etiqueta>;
}
