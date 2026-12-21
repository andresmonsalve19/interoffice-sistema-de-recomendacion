/**
 * Lo que comparten la API, el worker y la web sobre el carrito y la cotización del cliente
 * (tarea 6.3, ADR-023). Los precios salen siempre de la lista de la sesión en el servidor
 * (CLAUDE.md regla 4): aquí solo se suman.
 */
import type { DestinosCorreo } from './ajustes.js';
import type { TipoTextoLegal } from './textos-legales.js';
import { ivaDe } from './asesor.js';

/** Unidades por línea del carrito (igual que el CHECK de `CartItem.cantidad`). */
export const MAX_UNIDADES_LINEA = 9999;

/** Largo del número que se muestra: «N.º 000123». */
export const DIGITOS_NUMERO_COTIZACION = 6;

/** Por qué comercial confirma una línea (context/12 B44 y B45). Nunca dice cuánto stock hay. */
export type MotivoConfirmacion = 'AGOTADO' | 'PROXIMAMENTE' | 'SOBRE_STOCK';

/** Una línea del carrito con el precio de la lista de la sesión. */
export interface LineaCarritoCliente {
  id: string;
  tipo: 'producto' | 'paquete';
  referencia: string;
  nombre: string;
  /** El código del producto (un paquete no tiene). */
  codigo: string | null;
  cantidad: number;
  /** COP sin IVA por unidad, o `null` si la lista de la sesión no lo tiene. */
  precioSinIva: number | null;
  /** Comercial confirma la línea: pide más de lo que hay, o ya no se puede cotizar. */
  sujetaAConfirmacion: boolean;
  motivo: MotivoConfirmacion | null;
  /**
   * La primera foto del producto (de un paquete, la de su primer producto), para la miniatura
   * del resumen (B93). Ruta relativa a `/api/cliente/imagenes/`, como en las tarjetas.
   */
  imagen: { ruta: string; alt: string } | null;
}

export interface TotalesCotizacion {
  /** Suma de precio × cantidad, sin IVA. */
  subtotal: number;
  /** El IVA de cada unidad, redondeado al peso, por la cantidad (context/12 B58). */
  iva: number;
  total: number;
}

/**
 * Los totales de unas líneas con precio. El IVA de cada unidad se redondea al peso y se
 * multiplica por la cantidad (context/12 B58): así el PDF, el correo y la web suman lo mismo.
 */
export function totalesDe(
  lineas: readonly { precioSinIva: number; cantidad: number }[],
): TotalesCotizacion {
  let subtotal = 0;
  let iva = 0;
  for (const { precioSinIva, cantidad } of lineas) {
    subtotal += precioSinIva * cantidad;
    iva += ivaDe(precioSinIva) * cantidad;
  }
  return { subtotal, iva, total: subtotal + iva };
}

/**
 * A dónde va la cotización (context/12 B62, cambiado el 2026-12-15): siempre al correo que el
 * cliente tiene registrado, con copia oculta a comercial si el admin la fijó.
 */
export type DestinoCotizacion =
  /** Al correo registrado del cliente de la sesión, enmascarado (ADR-036). */
  | { tipo: 'registrado'; correo: string }
  /** El cliente ya no está activo: la cotización se guarda y se descarga el PDF. */
  | { tipo: 'ninguno' };

/** `GET /api/cliente/carrito` y la respuesta de cada cambio. */
export interface CarritoCliente {
  lineas: LineaCarritoCliente[];
  /** Solo de las líneas con precio. */
  totales: TotalesCotizacion;
  /**
   * Se puede enviar: hay líneas, todas tienen precio y ninguna está agotada o próximamente.
   * Las de «sobre stock» se cotizan y van marcadas.
   */
  cotizable: boolean;
  destino: DestinoCotizacion;
  /** El número de la última cotización de esta visita (va en el mensaje de WhatsApp), o `null`. */
  ultimaCotizacion: number | null;
}

/** Por qué no se pudo cambiar el carrito (409 `carrito_rechazado`). */
export type MotivoRechazoCarrito =
  'NO_EXISTE' | 'AGOTADO' | 'PROXIMAMENTE' | 'SIN_PRECIO' | 'CARRITO_LLENO';

/** `POST /api/cliente/cotizaciones`. */
export interface CotizacionCreada {
  id: string;
  /** Para mostrar: `numeroVisible(numero)`. */
  numero: number;
  /** El correo de destino, enmascarado; `null` si el cliente ya no está activo. */
  correo: string | null;
  totales: TotalesCotizacion;
  /**
   * El correo quedó en la cola del worker. `false` si no: la cotización quedó guardada y se
   * descarga, pero el correo no sale (la web lo dice). El motivo, en `sinCorreo`.
   */
  correoEnCamino: boolean;
  /**
   * Por qué no salió el correo: `tope` si el buzón, la conexión o el total del día llegaron a su
   * límite (solo cuentan los clientes que se registraron solos; la cotización no se le niega a
   * nadie por eso), `cola` si la cola no respondió y `sin_destino` si el cliente ya no está
   * activo (no hay a dónde enviarla).
   */
  sinCorreo: 'tope' | 'cola' | 'sin_destino' | null;
}

/** Lo que se dice de una línea por encima del stock, sin decir cuánto hay (context/12 B45). */
export const TEXTO_SOBRE_STOCK = 'Comercial confirma la cantidad disponible.';

/** La nota de las líneas marcadas con asterisco, en la web y en el PDF. */
export const NOTA_CONFIRMACION =
  '* Línea sujeta a confirmación de comercial antes de la orden de compra.';

/** El número de la cotización como se muestra: «000123». */
export function numeroVisible(numero: number): string {
  return String(numero).padStart(DIGITOS_NUMERO_COTIZACION, '0');
}

const PESOS = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
});

/**
 * Un valor en pesos, sin centavos: «$ 410.000», con espacio duro para que el signo no quede en
 * otra línea que la cifra (Intl usa espacios distintos según el motor; el PDF solo conoce el
 * espacio duro común).
 */
export function pesos(valor: number): string {
  return PESOS.format(valor).replace(/\s/g, '\u00a0');
}

/** Cola del worker que envía la cotización por correo. Datos: `TrabajoEnvioCotizacion`. */
export const COLA_ENVIAR_COTIZACION = 'cotizacion.enviar';

export interface TrabajoEnvioCotizacion {
  cotizacionId: string;
}

/**
 * Cola del worker que avisa a los admins activos que cambió algo sensible de Configuración
 * (docs/03 §30): con una sesión de admin robada, alguien podría ponerse a sí mismo de copia. El
 * nombre viene de cuando solo avisaba la copia a comercial. Datos: `TrabajoAvisoAjustes`.
 */
export const COLA_AVISO_COPIA_COMERCIAL = 'comercial.aviso-copia';

/**
 * Lo que cambió en Configuración y avisa la cola (ADR-042): el contacto que ven los clientes, el
 * texto de un correo, a quién más llega (ADR-050) o un texto legal (ADR-051). Con una sesión robada, alguien podría poner su
 * teléfono, un texto engañoso o su correo de copia; solo viajan los nombres de lo cambiado y, de
 * los destinatarios, los correos enmascarados (`a***@dominio`).
 */
export type TrabajoAvisoAjustes =
  | { cambio: 'contacto'; campos: CampoAvisoContacto[] }
  | { cambio: 'correo'; correo: string; restaurado: boolean }
  | { cambio: 'destinos'; correo: string; antes: DestinosCorreo; despues: DestinosCorreo }
  | { cambio: 'texto_legal'; tipo: TipoTextoLegal; version: string };

/** Los datos del contacto cuyo cambio se avisa, con el nombre que lleva el aviso. */
export const CAMPOS_AVISO_CONTACTO = {
  correoComercial: 'el correo de comercial',
  asesores: 'los asesores comerciales (nombres y teléfonos)',
  correoRespuestas: 'el correo que recibe las respuestas a las cotizaciones',
} as const;
export type CampoAvisoContacto = keyof typeof CAMPOS_AVISO_CONTACTO;

/** Unos reintentos: el aviso no es urgente, pero no debe perderse si el SMTP cae un rato. */
export const OPCIONES_COLA_AVISO_COPIA = {
  retryLimit: 4,
  retryDelay: 60,
  retryBackoff: true,
  expireInSeconds: 5 * 60,
  retentionSeconds: 24 * 60 * 60,
  deleteAfterSeconds: 7 * 24 * 60 * 60,
} as const;

/**
 * Reintentos con espera creciente: entre 1 y 2, 2 y 4, 4 y 8 y 8 y 16 minutos (pg-boss duplica
 * la espera en cada vuelta y le suma hasta otro tanto al azar): un servidor de correo caído suele
 * volver pronto. El worker no reenvía una que ya salió.
 */
export const OPCIONES_COLA_COTIZACION = {
  retryLimit: 4,
  retryDelay: 60,
  retryBackoff: true,
  expireInSeconds: 5 * 60,
  retentionSeconds: 24 * 60 * 60,
  deleteAfterSeconds: 7 * 24 * 60 * 60,
} as const;

/**
 * Lo más que puede tardar una cotización en quedar ENVIADA o FALLIDA con esos reintentos, en
 * minutos: la espera más larga de cada reintento (`retryDelay · 2^(n+1)`, con el azar al tope)
 * más cada intento a su tope (`expireInSeconds`). Una que sigue PENDIENTE después está atascada
 * (monitor «Envío de cotizaciones», ADR-049).
 */
export function minutosMaximosEnvioCotizacion(
  opciones: {
    retryLimit: number;
    retryDelay: number;
    expireInSeconds: number;
  } = OPCIONES_COLA_COTIZACION,
): number {
  let segundos = (opciones.retryLimit + 1) * opciones.expireInSeconds;
  for (let n = 0; n < opciones.retryLimit; n++) segundos += opciones.retryDelay * 2 ** (n + 1);
  return Math.ceil(segundos / 60);
}
