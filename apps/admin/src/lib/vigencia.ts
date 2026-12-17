/**
 * Cuándo avisar y cuándo salir del panel por tiempo (docs/03 §17, context/12 B37). Los plazos
 * son los de la API (apps/api/src/auth-admin/sesiones.ts): 30 min de inactividad y tope de 8 h.
 *
 * La API renueva la inactividad con cualquier petición autenticada, pero a lo sumo una vez por
 * minuto: la última renovación real puede ser hasta 1 min anterior a la última respuesta que vio
 * el panel. Por eso el panel cuenta 29 min desde esa respuesta y no 30.
 */
export const INACTIVIDAD_MS = 30 * 60_000;
export const INTERVALO_TOQUE_MS = 60_000;
export const CIERRE_INACTIVIDAD_MS = INACTIVIDAD_MS - INTERVALO_TOQUE_MS;
/** Aviso antes del cierre por inactividad: se puede seguir. */
export const AVISO_INACTIVIDAD_MS = 2 * 60_000;
/** Aviso antes del tope de 8 h: no se puede extender, solo guardar lo que se esté haciendo. */
export const AVISO_TOPE_MS = 5 * 60_000;
/** Cada cuánto se revisa (y al volver a la pestaña). */
export const REVISION_MS = 10_000;

export type Vigencia =
  | { tipo: 'vigente' }
  | { tipo: 'aviso_inactividad'; hasta: number }
  | { tipo: 'aviso_tope'; hasta: number }
  | { tipo: 'inactiva' }
  | { tipo: 'vencida' };

export function revisarVigencia({
  ahora,
  ultimaRespuesta,
  venceAt,
  topeAvisado,
  inactividadMs = INACTIVIDAD_MS,
}: {
  ahora: number;
  /** Última respuesta correcta de la API, de esta pestaña o de otra. */
  ultimaRespuesta: number;
  venceAt: number;
  /** La persona ya cerró el aviso del tope. */
  topeAvisado: boolean;
  /** El cierre por inactividad que rige (Configuración, ADR-042). */
  inactividadMs?: number;
}): Vigencia {
  if (ahora >= venceAt) return { tipo: 'vencida' };
  const cierre = ultimaRespuesta + inactividadMs - INTERVALO_TOQUE_MS;
  if (ahora >= cierre) return { tipo: 'inactiva' };
  // Si el tope llega antes que el cierre por inactividad, seguir no serviría: no se avisa.
  if (cierre < venceAt && ahora >= cierre - AVISO_INACTIVIDAD_MS) {
    return { tipo: 'aviso_inactividad', hasta: cierre };
  }
  if (!topeAvisado && venceAt - ahora <= AVISO_TOPE_MS)
    return { tipo: 'aviso_tope', hasta: venceAt };
  return { tipo: 'vigente' };
}
