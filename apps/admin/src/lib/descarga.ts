'use client';

import type { ArchivoDescargado } from './api';

/**
 * Guarda en el equipo un archivo que llegó de la API: un enlace temporal a un `blob:` del mismo
 * origen que se pulsa y se quita. El nombre viene de la API o del respaldo.
 */
export function guardarArchivo(archivo: ArchivoDescargado, respaldo: string): void {
  const url = URL.createObjectURL(archivo.datos);
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = archivo.nombre ?? respaldo;
  enlace.hidden = true;
  document.body.append(enlace);
  enlace.click();
  enlace.remove();
  // Se libera después: algunos navegadores leen el blob cuando ya volvió el clic.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
