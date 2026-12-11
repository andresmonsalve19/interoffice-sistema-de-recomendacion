import { z } from 'zod';
import { camposPaginacion } from '../comun/paginacion.js';
import { texto, uuid } from '../comun/esquemas.js';

/** Tipos que se pueden importar. Productos espera su plantilla (context/12 B14). */
export const TIPOS_IMPORTABLES = ['CLIENTES', 'STOCK', 'LISTA'] as const;

/** Estados de una importación (el enum de Prisma). */
export const ESTADOS_IMPORTACION = [
  'PENDIENTE',
  'VALIDANDO',
  'VISTA_PREVIA',
  'APLICANDO',
  'COMPLETADA',
  'FALLIDA',
  'CANCELADA',
] as const;

/**
 * Query de la subida (el cuerpo es el archivo). El modo se elige al subir: la vista previa debe
 * mostrar lo que un reemplazo quitaría (ADR-009 §4).
 */
export const esquemaSubida = z
  .strictObject({
    tipo: z.enum([...TIPOS_IMPORTABLES, 'PRODUCTOS']),
    modo: z.enum(['UPSERT', 'REEMPLAZO']),
    listaId: uuid().optional(),
    /** Nombre del archivo en el equipo del admin: solo para mostrarlo, nunca como ruta. */
    nombre: texto(200),
  })
  .superRefine((subida, contexto) => {
    if (subida.tipo === 'PRODUCTOS') {
      contexto.addIssue({
        code: 'custom',
        path: ['tipo'],
        message: 'La importación de productos aún no está disponible.',
      });
    }
    if (subida.tipo === 'STOCK' && subida.modo === 'REEMPLAZO') {
      contexto.addIssue({
        code: 'custom',
        path: ['modo'],
        message: 'El stock solo se importa en modo upsert.',
      });
    }
    if (subida.tipo === 'LISTA' && subida.listaId === undefined) {
      contexto.addIssue({ code: 'custom', path: ['listaId'], message: 'Elija la lista.' });
    }
    if (subida.tipo !== 'LISTA' && subida.listaId !== undefined) {
      contexto.addIssue({
        code: 'custom',
        path: ['listaId'],
        message: 'Solo la importación de una lista lleva lista.',
      });
    }
  })
  .transform((subida) => ({
    ...subida,
    tipo: subida.tipo as (typeof TIPOS_IMPORTABLES)[number],
  }));

export type Subida = z.output<typeof esquemaSubida>;

export const esquemaFiltroImportaciones = z.strictObject({
  ...camposPaginacion,
  tipo: z.enum(TIPOS_IMPORTABLES).optional(),
  estado: z.enum(ESTADOS_IMPORTACION).optional(),
});

export type FiltroImportaciones = z.output<typeof esquemaFiltroImportaciones>;

/** Plantillas que se pueden descargar (`/importaciones/plantillas/:tipo`). */
export const esquemaTipoPlantilla = z.enum(['clientes', 'stock', 'lista']);
