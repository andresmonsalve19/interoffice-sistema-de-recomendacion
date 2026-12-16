/**
 * Lo que comparten la API y la web del cliente sobre el chat del asesor y sus tarjetas de
 * producto (tarea 6.2, ADR-022).
 */

/** Largo máximo de un mensaje del cliente al asesor. */
export const LARGO_MAXIMO_MENSAJE_CHAT = 2000;

/** Tope de ids por consulta de tarjetas: las de una respuesta o una comparación. */
export const MAX_IDS_TARJETAS = 20;

/**
 * Días que se guarda una conversación desde que se creó (context/12 B91, decidido por el usuario
 * el 2026-12-16). Después el worker la borra con sus mensajes (ADR-037); el cliente ya no la ve
 * desde que cumple este plazo.
 */
export const RETENCION_CONVERSACIONES_DIAS = 90;

/** El plazo de `RETENCION_CONVERSACIONES_DIAS` en milisegundos. */
export const RETENCION_CONVERSACIONES_MS = RETENCION_CONVERSACIONES_DIAS * 24 * 60 * 60_000;

/** Lo creado antes de este momento ya cumplió la retención. */
export function limiteRetencionConversaciones(ahora: number): Date {
  return new Date(ahora - RETENCION_CONVERSACIONES_MS);
}

/**
 * El worker borra todos los días a las 3:30 de la mañana en Colombia, con poco tráfico. Colombia
 * está en UTC−5 todo el año (sin horario de verano): la vuelta es a las 8:30 UTC.
 */
export const CRON_RETENCION_CONVERSACIONES = '30 3 * * *';
export const ZONA_RETENCION_CONVERSACIONES = 'America/Bogota';
const VUELTA_UTC = { horas: 8, minutos: 30 } as const;
const DIA_MS = 24 * 60 * 60_000;

/** La vuelta del worker del mismo día UTC que `instante`. */
function vueltaDelDia(instante: number): number {
  const dia = new Date(instante);
  dia.setUTCHours(VUELTA_UTC.horas, VUELTA_UTC.minutos, 0, 0);
  return dia.getTime();
}

/**
 * Cuándo se borra una conversación creada en `creada`: la primera vuelta del worker después de
 * cumplir los 90 días (el worker borra lo creado antes de `limiteRetencionConversaciones`, sin
 * igualdad). Con `ahora`, nunca antes de la próxima vuelta: si la de su fecha ya pasó (la sesión
 * seguía abierta y el worker la saltó), se borra en la siguiente.
 */
export function fechaBorradoConversacion(creada: Date, ahora?: number): Date {
  const fecha = primeraVueltaDespues(creada.getTime() + RETENCION_CONVERSACIONES_MS);
  return new Date(ahora === undefined ? fecha : Math.max(fecha, primeraVueltaDespues(ahora)));
}

/** La primera vuelta del worker estrictamente después de `instante`. */
function primeraVueltaDespues(instante: number): number {
  const vuelta = vueltaDelDia(instante);
  return vuelta > instante ? vuelta : vuelta + DIA_MS;
}

/**
 * Las conversaciones creadas antes de este momento ya se habrán borrado en `hasta`: su
 * `fechaBorradoConversacion` es igual o anterior a `hasta`. Para avisar con tiempo.
 */
export function limiteBorradoHasta(hasta: number): Date {
  const vuelta = vueltaDelDia(hasta);
  return limiteRetencionConversaciones(vuelta <= hasta ? vuelta : vuelta - DIA_MS);
}

/**
 * Días antes del borrado en que el panel avisa de los casos activos de la memoria que salieron de
 * una conversación: se van con ella (ADR-029 §8). Decidido por el usuario el 2026-12-16 (B91):
 * aviso en el panel, para reescribirlos a mano si se quieren conservar.
 */
export const AVISO_BORRADO_CASOS_DIAS = 14;

/** La cola de pg-boss de la limpieza diaria de las conversaciones viejas (worker). */
export const COLA_RETENCION_CONVERSACIONES = 'conversaciones.retencion';

/**
 * IVA de los precios de las listas, en por ciento: «Precios mas IVA 19%» (context/07). Los
 * precios de la BD no lo incluyen.
 */
export const TASA_IVA = 19;

/**
 * El IVA de un valor en pesos, redondeado al peso: los precios en COP no llevan centavos. El
 * redondeo es provisional hasta que Interoffice lo confirme (context/12 B58).
 */
export function ivaDe(sinIva: number): number {
  return Math.round((sinIva * TASA_IVA) / 100);
}

/** El valor con el IVA incluido. */
export function conIva(sinIva: number): number {
  return sinIva + ivaDe(sinIva);
}

/** Los estados de inventario (context/09). */
export type EstadoProducto = 'DISPONIBLE' | 'AGOTADO' | 'PROXIMAMENTE' | 'NO_APLICA';

/**
 * Una tarjeta de producto o de paquete para la web, con el precio de la lista de la sesión:
 * `POST /api/cliente/tarjetas`. Sin stock (solo el estado) y sin otra lista.
 */
export interface TarjetaProducto {
  id: string;
  tipo: 'producto' | 'paquete';
  /** Del producto; en un paquete, sus referencias unidas con « + ». */
  referencia: string;
  nombre: string;
  codigo: string | null;
  /** El nombre de la categoría (en un paquete, la de su primer producto). */
  categoria: string;
  estado: EstadoProducto;
  /** Solo si llega próximamente y la fecha no ha pasado (AAAA-MM-DD). */
  disponibleDesde: string | null;
  caracteristicas: string[];
  mecanismo: string | null;
  brazo: string | null;
  /** Ruta relativa a `/api/cliente/imagenes/`. */
  imagen: { ruta: string; alt: string } | null;
  /** Solo en un paquete: los productos que trae. */
  items: { id: string; referencia: string; nombre: string }[];
  /** COP sin IVA, o `null` si la lista no tiene precio para él (la web ofrece el contacto). */
  precioSinIva: number | null;
}
