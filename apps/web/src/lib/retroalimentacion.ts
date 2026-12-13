import type { ValorRetroalimentacion } from '@interoffice/shared';
import { pedirApi } from './api';

export interface Calificacion {
  conversacionId: string;
  mensajeId: string;
  valor: ValorRetroalimentacion;
  /** Opcional; vacío no se manda. */
  comentario?: string;
}

/**
 * Califica una respuesta del asesor (`POST /api/cliente/retroalimentacion`, ADR-024). Votar
 * otra vez reemplaza el voto y el comentario. Lanza `ErrorApi` si la API lo rechaza.
 */
export async function calificar(calificacion: Calificacion, senal?: AbortSignal): Promise<void> {
  const comentario = calificacion.comentario?.trim();
  await pedirApi<void>('retroalimentacion', {
    cuerpo: {
      conversacionId: calificacion.conversacionId,
      mensajeId: calificacion.mensajeId,
      valor: calificacion.valor,
      ...(comentario ? { comentario } : {}),
    },
    ...(senal ? { senal } : {}),
  });
}
