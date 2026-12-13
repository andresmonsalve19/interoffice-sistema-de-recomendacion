import { esModeloValido } from '@interoffice/ai';
import { ProveedorIA } from '@interoffice/db';
import { z } from 'zod';

export const proveedor = z.enum(ProveedorIA);
export const MENSAJE_MODELO = 'Escriba el nombre del modelo como lo da el proveedor, sin espacios.';

/** Un proveedor y un modelo con nombre válido (respaldo, modelo económico del tope, precios). */
export const esquemaModelo = z
  .strictObject({ proveedor, modelo: z.string().max(100) })
  .refine((datos) => esModeloValido(datos.proveedor, datos.modelo), {
    path: ['modelo'],
    message: MENSAJE_MODELO,
  });
