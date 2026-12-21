/**
 * «Contactar asesor» (ADR-050): el cliente pide que lo contacte una persona, con un comentario
 * opcional, y a los asesores que fijó el admin les llega un correo.
 */
import { OPCIONES_COLA_COTIZACION } from './cotizacion.js';

/** Largo máximo del comentario del cliente. */
export const LARGO_MAXIMO_COMENTARIO_SOLICITUD = 500;

/** `POST /api/cliente/solicitud-asesor`. */
export interface SolicitudAsesorCreada {
  /** El correo registrado del cliente, enmascarado: ahí le responde el asesor. */
  correo: string;
  /** El número de la cotización que va adjunta, o `null`. */
  cotizacion: number | null;
}

/** Un producto elegido que aún no va en una cotización, copiado al pedir el asesor. */
export interface ProductoSolicitud {
  referencia: string;
  codigo: string | null;
  cantidad: number;
}

/** Cola del worker que les envía la solicitud a los asesores. Datos: `TrabajoSolicitudAsesor`. */
export const COLA_SOLICITUD_ASESOR = 'asesor.solicitud';

export interface TrabajoSolicitudAsesor {
  solicitudId: string;
}

/** Los mismos reintentos de la cotización: un correo caído suele volver pronto. */
export const OPCIONES_COLA_SOLICITUD_ASESOR = OPCIONES_COLA_COTIZACION;
