import type { EstadoConversacion } from './gasto';
import { AGENTE, esAgente } from './ia';

/** Lo que devuelve `admin-api/conversaciones`, `cotizaciones` y `retroalimentacion` (4.6). */

export type ValorRetro = 'UP' | 'DOWN';
export const NOMBRE_RETRO: Record<ValorRetro, string> = { UP: 'Útil', DOWN: 'No útil' };

export type RolMensaje = 'USUARIO' | 'ASISTENTE' | 'HERRAMIENTA' | 'SISTEMA';
export const NOMBRE_ROL: Record<RolMensaje, string> = {
  USUARIO: 'Cliente',
  ASISTENTE: 'Asesor IA',
  HERRAMIENTA: 'Herramienta',
  SISTEMA: 'Sistema',
};

/** Nombre del agente de un uso; uno que el panel no conoce se muestra tal cual. */
export function nombreAgente(agente: string): string {
  return esAgente(agente) ? AGENTE[agente].nombre : agente;
}

export interface ClienteBreve {
  id: string;
  nombre: string;
}

export interface ConversacionFila {
  id: string;
  createdAt: string;
  updatedAt: string;
  estado: EstadoConversacion;
  lista: number;
  puntaje: number | null;
  cliente: ClienteBreve | null;
  mensajes: number;
  cotizaciones: number;
  positivas: number;
  negativas: number;
  costoUsd: number;
}

export interface Mensaje {
  id: string;
  rol: RolMensaje;
  contenido: string;
  tokensIn: number;
  tokensOut: number;
  createdAt: string;
}

export interface Calificacion {
  id: string;
  valor: ValorRetro;
  comentario: string | null;
  messageId: string | null;
  createdAt: string;
}

export interface ConversacionDetalle {
  id: string;
  createdAt: string;
  updatedAt: string;
  estado: EstadoConversacion;
  lista: number;
  resumen: string | null;
  puntaje: number | null;
  cliente: ClienteBreve | null;
  mensajes: Mensaje[];
  mensajesOmitidos: number;
  recomendaciones: {
    id: string;
    motivo: string;
    aceptada: boolean | null;
    createdAt: string;
    producto: { id: string; codigo: string | null; referencia: string; nombre: string } | null;
  }[];
  cotizaciones: { id: string; numero: number; createdAt: string; total: number }[];
  retroalimentacion: Calificacion[];
  uso: {
    costoUsd: number;
    llamadas: number;
    porAgente: {
      agente: string;
      llamadas: number;
      tokensIn: number;
      tokensOut: number;
      costoUsd: number;
    }[];
  };
}

export interface CotizacionFila {
  id: string;
  numero: number;
  createdAt: string;
  conversacionId: string | null;
  lista: number;
  cliente: ClienteBreve | null;
  subtotal: number;
  iva: number;
  total: number;
  items: number;
  envios: number;
}

export interface CotizacionDetalle extends Omit<CotizacionFila, 'items' | 'envios'> {
  ivaPorcentaje: number;
  tienePdf: boolean;
  enviadaA: string[];
  items: {
    id: string;
    codigo: string | null;
    referencia: string;
    descripcion: string;
    cantidad: number;
    precioUnit: number;
    totalLinea: number;
    productoId: string | null;
  }[];
}

export interface RetroFila {
  id: string;
  valor: ValorRetro;
  comentario: string | null;
  createdAt: string;
  conversacionId: string;
  mensaje: { id: string; rol: RolMensaje; extracto: string } | null;
}

/** Las calificaciones de cada mensaje, para mostrarlas junto a él. */
export function calificacionesPorMensaje(
  calificaciones: readonly Calificacion[],
): Map<string | null, Calificacion[]> {
  const mapa = new Map<string | null, Calificacion[]>();
  for (const calificacion of calificaciones) {
    const clave = calificacion.messageId;
    mapa.set(clave, [...(mapa.get(clave) ?? []), calificacion]);
  }
  return mapa;
}

/**
 * Desde y hasta en orden: si la persona los escribió al revés, se intercambian en vez de pedirle
 * a la API un rango vacío (la API respondería 400).
 */
export function fechasEnOrden(desde: string, hasta: string): { desde: string; hasta: string } {
  return desde && hasta && desde > hasta ? { desde: hasta, hasta: desde } : { desde, hasta };
}
