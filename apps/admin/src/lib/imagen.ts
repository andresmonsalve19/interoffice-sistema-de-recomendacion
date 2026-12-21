/** Tipos de imagen que acepta la API (se recodifican a WebP). */
export const TIPOS_IMAGEN = 'image/jpeg,image/png,image/webp';
/** Como `TOPE_IMAGEN` de la API. */
const TOPE_IMAGEN = 5 * 1024 * 1024;

/** Por qué un archivo no sirve como imagen de un producto, o `null`. La API lo vuelve a revisar. */
export function problemaImagen({ type, size }: { type: string; size: number }): string | null {
  if (!TIPOS_IMAGEN.split(',').includes(type)) return 'Elija una imagen JPG, PNG o WebP.';
  if (size > TOPE_IMAGEN) return 'La imagen pesa más de 5 MB: elija una más liviana.';
  if (size === 0) return 'El archivo está vacío: elija otra imagen.';
  return null;
}
