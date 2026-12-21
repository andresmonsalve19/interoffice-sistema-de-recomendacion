import { numero } from './catalogo';
import type { EstadoConversacion } from './gasto';
import { AGENTE, esAgente, type Proveedor } from './ia';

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
  /** Cliente ficticio (datos de prueba): se marca junto al nombre. */
  esPrueba: boolean;
}

/** Número de una lista en los filtros: el mismo tope de la API (hasta 4 cifras). */
export const PATRON_LISTA = /^[1-9]\d{0,3}$/;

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

export type EstadoEvaluacion = 'EN_CURSO' | 'CALIFICADA' | 'FALLIDA';
export const NOMBRE_ESTADO_EVALUACION: Record<EstadoEvaluacion, string> = {
  EN_CURSO: 'Calificación en curso',
  CALIFICADA: 'Calificada',
  FALLIDA: 'No se pudo calificar',
};

/** Por qué no se pudo calificar, según el código que guarda la API (nunca texto del modelo). */
const NOMBRE_ERROR_EVALUACION: Record<string, string> = {
  RESPUESTA_INVALIDA: 'El modelo devolvió una respuesta que no sigue la rúbrica',
  TIEMPO: 'Se acabó el tiempo de espera',
  PROVEEDOR: 'Falló el proveedor de IA',
  SIN_CLAVE: 'No hay una clave activa del proveedor',
  SIN_CONFIGURACION: 'El evaluador no tiene un modelo configurado',
  SIN_PROMPT: 'El evaluador no tiene un prompt activo',
  PRESUPUESTO: 'Se alcanzó el tope de gasto de la IA',
  CAMBIO: 'La conversación cambió mientras se calificaba',
  PASADA_CORTADA: 'La pasada se detuvo antes de calificarla',
  CANCELADA: 'El servicio se apagó mientras se calificaba',
  INTERNO: 'Error interno de la API',
};

export function nombreErrorEvaluacion(codigo: string): string {
  return NOMBRE_ERROR_EVALUACION[codigo] ?? `Error ${codigo}`;
}

/** Los criterios de la rúbrica del evaluador (docs/04 §6), con su nombre en el panel. */
export const NOMBRE_CRITERIO: Record<string, string> = {
  entendimiento: 'Entendimiento de la necesidad',
  pertinencia: 'Pertinencia',
  completitud: 'Completitud (complementos y paquetes)',
  exactitud: 'Exactitud (sin inventos)',
  politicas: 'Cumplimiento de políticas',
  claridad: 'Claridad',
  eficiencia: 'Eficiencia (turnos)',
};

/** Puntaje máximo de un criterio, y el puntaje desde el que cuenta como falla (docs/04 §6). */
export const PUNTAJE_MAXIMO_CRITERIO = 5;
export const UMBRAL_FALLA = 2;

export interface EvaluacionConversacion {
  estado: EstadoEvaluacion;
  intentos: number;
  /** Un código (`RESPUESTA_INVALIDA`, `TIEMPO`…), nunca un texto del modelo. */
  error: string | null;
  /** Desde cuándo se vuelve a intentar; null si no hay reintento pendiente. */
  proximoIntentoAt: string | null;
  /** Los intentos que cuentan antes de esperar un mensaje nuevo. */
  intentosMaximos: number;
  /** Se suprimieron los datos del cliente: la conversación ya no se vuelve a calificar. */
  suprimida: boolean;
  calificadaAt: string | null;
  proveedor: Proveedor | null;
  modelo: string | null;
  /** Los motivos se borraron al suprimir los datos del cliente (los puntajes quedan). */
  motivosSuprimidos: boolean;
  criterios: {
    criterio: string;
    puntaje: number | null;
    /** Texto del modelo; queda en null al suprimir al cliente. */
    motivo: string | null;
    critico: boolean;
  }[];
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
  /** El cliente pidió suprimir sus datos: ya no tiene texto ni puede ser un caso de la memoria. */
  suprimida: boolean;
  /**
   * Guardar un caso desde una conversación está encendido en la API
   * (`MEMORIA_DESDE_CONVERSACION`): apagado hasta que el aviso de privacidad lo cubra.
   */
  memoriaDesdeConversacion: boolean;
  evaluacion: EvaluacionConversacion | null;
  /** Los más recientes, hasta 500: `mensajesOmitidos` son los primeros que no se cargaron. */
  mensajes: Mensaje[];
  mensajesOmitidos: number;
  /** Lo que pasó del tope (200) de cada parte. */
  omitidos: { recomendaciones: number; cotizaciones: number; retroalimentacion: number };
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
  /** La suma de las cantidades de sus líneas. */
  unidades: number;
  destinatarios: number;
  envioEstado: EstadoEnvio | null;
  enviadaAt: string | null;
  venta: { estado: EstadoVenta; motivo: MotivoPerdida | null };
}

/** Cómo va la venta de una cotización (docs/11 etapa 6). Empieza sin marcar. */
export type EstadoVenta = 'SIN_MARCAR' | 'EN_SEGUIMIENTO' | 'GANADA' | 'PERDIDA';
export const NOMBRE_VENTA: Record<EstadoVenta, string> = {
  SIN_MARCAR: 'Sin marcar',
  EN_SEGUIMIENTO: 'En seguimiento',
  GANADA: 'Ganada',
  PERDIDA: 'Perdida',
};
export const TONO_VENTA = {
  SIN_MARCAR: 'apagado',
  EN_SEGUIMIENTO: 'neutro',
  GANADA: 'bien',
  PERDIDA: 'alerta',
} as const satisfies Record<EstadoVenta, string>;

/** Por qué se perdió (context/12 B94 punto 15). «Otro» lleva una nota corta. */
export type MotivoPerdida =
  'PRECIO' | 'OTRO_PROVEEDOR' | 'STOCK_O_ENTREGA' | 'YA_NO_LO_NECESITA' | 'OTRO';
export const NOMBRE_MOTIVO_PERDIDA: Record<MotivoPerdida, string> = {
  PRECIO: 'Precio',
  OTRO_PROVEEDOR: 'Compró a otro proveedor',
  STOCK_O_ENTREGA: 'Stock o entrega',
  YA_NO_LO_NECESITA: 'Ya no lo necesita',
  OTRO: 'Otro',
};
/** Igual que la API y el CHECK de la BD. */
export const MAX_NOTA_VENTA = 200;

/** La venta en el detalle de la cotización, con quién y cuándo la marcó. */
export interface VentaCotizacion {
  estado: EstadoVenta;
  motivo: MotivoPerdida | null;
  nota: string | null;
  marcadaAt: string | null;
  marcadaPor: string | null;
}

/** Cómo va el correo de la cotización; `null` si no tiene destinatarios. */
export type EstadoEnvio = 'PENDIENTE' | 'ENVIADA' | 'FALLIDA' | 'NO_ENVIADA';

/** El estado del correo en palabras, con el tono de su etiqueta. */
export function envioVisible(estado: EstadoEnvio | null): {
  texto: string;
  tono: 'neutro' | 'bien' | 'alerta' | 'apagado';
} {
  switch (estado) {
    case 'ENVIADA':
      return { texto: 'Enviada', tono: 'bien' };
    case 'PENDIENTE':
      return { texto: 'En cola', tono: 'neutro' };
    case 'FALLIDA':
      return { texto: 'No se pudo enviar', tono: 'alerta' };
    // El destino o el total del día llegaron a su tope: el cliente solo la descargó.
    case 'NO_ENVIADA':
      return { texto: 'Sin enviar: tope del día', tono: 'alerta' };
    default:
      return { texto: 'Sin correo', tono: 'apagado' };
  }
}

export interface CotizacionDetalle extends Omit<
  CotizacionFila,
  'items' | 'unidades' | 'destinatarios' | 'venta'
> {
  venta: VentaCotizacion;
  ivaPorcentaje: number;
  enviadaA: string[];
  /** Copia oculta a comercial fijada al cotizar; `null` si no la hubo. */
  copiaA: string | null;
  /** Los demás destinatarios de Configuración → Correos al cotizar (ADR-050). */
  otrosPara: string[];
  cc: string[];
  cco: string[];
  items: {
    id: string;
    codigo: string | null;
    referencia: string;
    descripcion: string;
    cantidad: number;
    precioUnit: number;
    totalLinea: number;
    productoId: string | null;
    paqueteId: string | null;
    motivoConfirmacion: 'SOBRE_STOCK' | 'AGOTADO' | 'PROXIMAMENTE' | null;
  }[];
}

export interface RetroFila {
  id: string;
  valor: ValorRetro;
  comentario: string | null;
  createdAt: string;
  conversacionId: string;
  /** El cliente de la conversación, si se identificó. */
  cliente: ClienteBreve | null;
  /** El extracto llega solo si el mensaje es del asesor; el del cliente se lee en el detalle. */
  mensaje: { id: string; rol: RolMensaje; extracto: string | null } | null;
}

/**
 * Las calificaciones de cada mensaje cargado, para mostrarlas junto a él; las de toda la
 * conversación (sin mensaje) y las de mensajes que no se cargaron (más allá de los 500), aparte.
 */
export function agruparCalificaciones(
  calificaciones: readonly Calificacion[],
  mensajesCargados: ReadonlySet<string>,
): {
  porMensaje: Map<string, Calificacion[]>;
  generales: Calificacion[];
  deOmitidos: Calificacion[];
} {
  const porMensaje = new Map<string, Calificacion[]>();
  const generales: Calificacion[] = [];
  const deOmitidos: Calificacion[] = [];
  for (const calificacion of calificaciones) {
    const id = calificacion.messageId;
    if (id === null) generales.push(calificacion);
    else if (!mensajesCargados.has(id)) deOmitidos.push(calificacion);
    else porMensaje.set(id, [...(porMensaje.get(id) ?? []), calificacion]);
  }
  return { porMensaje, generales, deOmitidos };
}

/**
 * Desde y hasta en orden: si la persona los escribió al revés, se intercambian en vez de pedirle
 * a la API un rango vacío (la API respondería 400).
 */
export function fechasEnOrden(desde: string, hasta: string): { desde: string; hasta: string } {
  return desde && hasta && desde > hasta ? { desde: hasta, hasta: desde } : { desde, hasta };
}

/**
 * Los filtros de la dirección con las fechas en orden, también si alguien las escribió al revés
 * en la dirección; `intercambiadas` permite decirlo en el estado de la página.
 */
export function conFechasEnOrden<F extends { desde: string; hasta: string }>(
  filtros: F,
): { filtros: F; intercambiadas: boolean } {
  const fechas = fechasEnOrden(filtros.desde, filtros.hasta);
  return { filtros: { ...filtros, ...fechas }, intercambiadas: fechas.desde !== filtros.desde };
}

/** Texto para el estado de la página cuando se intercambiaron las fechas. */
export const AVISO_FECHAS = ' Se intercambiaron las fechas «Desde» y «Hasta».';

/** «1 útil», «2 útiles, 1 no útil» o «Sin calificar», en texto como el diseño. */
export function textoCalificaciones(positivas: number, negativas: number): string {
  const partes = [
    positivas > 0 ? `${numero(positivas)} ${positivas === 1 ? 'útil' : 'útiles'}` : null,
    negativas > 0 ? `${numero(negativas)} ${negativas === 1 ? 'no útil' : 'no útiles'}` : null,
  ].filter(Boolean);
  return partes.length > 0 ? partes.join(', ') : 'Sin calificar';
}
