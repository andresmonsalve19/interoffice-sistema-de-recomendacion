import type { SolicitudAsesorCreada } from '@interoffice/shared';
import { pedirApi } from './api';

/**
 * Pide que un asesor contacte al cliente (`POST /api/cliente/solicitud-asesor`, ADR-050). El
 * comentario es opcional; vacío no se manda. Lanza `ErrorApi` si la API lo rechaza.
 */
export function pedirAsesor(comentario: string): Promise<SolicitudAsesorCreada> {
  const texto = comentario.trim();
  return pedirApi<SolicitudAsesorCreada>('solicitud-asesor', {
    cuerpo: texto ? { comentario: texto } : {},
  });
}
