/**
 * Respuestas de las rutas del catálogo, las listas y los clientes (`/admin-api`, tarea 3.4) que
 * usa el panel (tarea 4.2), y cómo se muestran. La API valida todo de nuevo: los topes de aquí
 * solo avisan antes de enviar.
 */

/** Los mismos topes de `@interoffice/shared` (catalogo.ts). */
export const PRECIO_MAXIMO = 1_000_000_000;
export const STOCK_MAXIMO = 10_000_000;
export const LARGO_MAXIMO_NOTA_STOCK = 300;
export const LARGO_MAXIMO_MOTIVO = 200;

export interface Pagina<T> {
  filas: T[];
  total: number;
  pagina: number;
  porPagina: number;
}

export const TIPOS_PRODUCTO = {
  SILLA: 'Silla',
  PARTE: 'Parte',
  KIT: 'Kit',
  TAPIZADO: 'Tapizado',
  ADICIONAL: 'Adicional',
} as const;
export type TipoProducto = keyof typeof TIPOS_PRODUCTO;

export const ESTADOS_PRODUCTO = {
  DISPONIBLE: 'Disponible',
  AGOTADO: 'Agotado',
  PROXIMAMENTE: 'Próximamente',
  NO_APLICA: 'Sin inventario',
} as const;
export type EstadoProducto = keyof typeof ESTADOS_PRODUCTO;

export const TIPOS_CLIENTE = { PERSONA_NATURAL: 'Persona natural', EMPRESA: 'Empresa' } as const;
export type TipoCliente = keyof typeof TIPOS_CLIENTE;

export const TIPOS_DOCUMENTO = { CC: 'CC', NIT: 'NIT', CE: 'CE' } as const;
export type TipoDocumento = keyof typeof TIPOS_DOCUMENTO;

export const ORIGENES_CLIENTE = {
  IMPORTACION: 'Importación',
  REGISTRO: 'Registro en el sitio',
  ADMIN: 'Panel',
  SEED: 'Datos de prueba',
} as const;
export type OrigenCliente = keyof typeof ORIGENES_CLIENTE;

export interface Categoria {
  id: string;
  slug: string;
  nombre: string;
  orden: number;
  productos: number;
}

export interface Lista {
  id: string;
  numero: number;
  nombre: string;
  descripcion: string | null;
  vigencia: string | null;
  esDefault: boolean;
  precios: number;
  clientes: number;
}

export interface ProductoFila {
  id: string;
  codigo: string | null;
  referencia: string;
  nombre: string;
  familia: string | null;
  tipo: TipoProducto;
  estado: EstadoProducto;
  stock: number | null;
  activo: boolean;
  esPrueba: boolean;
  categoria: { id: string; nombre: string };
  /** Solo la principal (la primera por orden). */
  imagenes: { id: string; path: string }[];
  precios: { priceListId: string; precio: number }[];
}

/** Lo que cambia `PUT productos/:id/inventario`. */
export interface Inventario {
  estado: EstadoProducto;
  stock: number | null;
  disponibleDesde: string | null;
  notaStock: string | null;
}

export interface ProductoDetalle extends Inventario {
  id: string;
  codigo: string | null;
  referencia: string;
  nombre: string;
  familia: string | null;
  alias: string[];
  tipo: TipoProducto;
  categoryId: string;
  descripcion: string;
  atributos: Record<string, unknown>;
  activo: boolean;
  esPrueba: boolean;
  createdAt: string;
  updatedAt: string;
  categoria: { id: string; nombre: string };
  imagenes: { id: string; path: string; alt: string | null; orden: number }[];
  precios: { precio: number; lista: { id: string; numero: number; nombre: string } }[];
  paquetes: { id: string; nombre: string }[];
}

export interface Movimiento {
  id: string;
  delta: number;
  motivo: string;
  createdAt: string;
  importJobId: string | null;
  actor: { id: string; nombre: string } | null;
}

export interface PrecioFila {
  id: string;
  precio: number;
  updatedAt: string;
  producto: {
    id: string;
    codigo: string | null;
    referencia: string;
    nombre: string;
    activo: boolean;
  } | null;
  paquete: { id: string; nombre: string } | null;
}

export interface Cliente {
  id: string;
  tipo: TipoCliente;
  tipoDoc: TipoDocumento;
  documento: string;
  dv: number | null;
  nombre: string;
  correo: string;
  listaId: string;
  origen: OrigenCliente;
  habeasDataAt: string | null;
  habeasDataVersion: string | null;
  /** Cuándo aceptó la casilla aparte del seguimiento comercial; nulo si no la aceptó. */
  seguimientoAt: string | null;
  seguimientoVersion: string | null;
  activo: boolean;
  esPrueba: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ClienteFila extends Cliente {
  lista: { numero: number; nombre: string };
}

export interface ClienteDetalle extends ClienteFila {
  cotizaciones: number;
}

export interface AvisoCampo {
  campo: string;
  mensaje: string;
}

export interface ClienteGuardado extends Cliente {
  avisos: AvisoCampo[];
  sesionesCerradas?: number;
}

/** La contraseña de un cliente (ADR-036): si la tiene y su tope de intentos; nunca el hash. */
export interface EstadoContrasena {
  tiene: boolean;
  /** ISO 8601; `null` si no tiene. */
  creadaAt: string | null;
  /** Contraseñas equivocadas en las últimas 24 horas. */
  fallidos: number;
  maximo: number;
  bloqueado: boolean;
  /** ISO 8601; `null` si no está bloqueado. */
  hasta: string | null;
}

const NUMERO = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
const FECHA_HORA = new Intl.DateTimeFormat('es-CO', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'America/Bogota',
});

/** IVA de Colombia que se suma a los precios de las listas (CLAUDE.md: precios más IVA 19 %). */
export const IVA_PORCENTAJE = 19;

/**
 * Precio con IVA, solo de referencia en el panel (la cotización lo calcula en la API). Es la
 * misma cuenta de `conIva` en `@interoffice/shared`: el IVA redondeado al peso y sumado. Ese
 * redondeo es provisional (context/12 B58): si cambia allá, cambia aquí.
 */
export function conIva(precio: number): number {
  return precio + Math.round((precio * IVA_PORCENTAJE) / 100);
}

/**
 * Pesos como los escribe el diseño del panel: «$410.000», sin decimales y sin espacio (los
 * precios de la BD son sin IVA).
 */
export function pesos(valor: number): string {
  return `${valor < 0 ? '-' : ''}$${NUMERO.format(Math.abs(valor))}`;
}

export function numero(valor: number): string {
  return NUMERO.format(valor);
}

/** Fecha y hora de Colombia, la de la empresa, sin importar el reloj del equipo. */
export function fechaHora(iso: string): string {
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return '';
  // La hora no se parte («1:53 p.» y «m.» en otra línea): espacios duros dentro de la hora; el
  // renglón solo se corta después de la coma de la fecha.
  return FECHA_HORA.format(fecha).replace(/\s([ap])\.\s?m\./g, '\u00a0$1.\u00a0m.');
}

const FECHA_CORTA = new Intl.DateTimeFormat('es-CO', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'America/Bogota',
});

/** Solo la fecha, en números y en la hora de Colombia («02/12/2026»). `''` si la fecha no sirve. */
export function fechaCorta(iso: string): string {
  const fecha = new Date(iso);
  return Number.isNaN(fecha.getTime()) ? '' : FECHA_CORTA.format(fecha);
}

/** Las partes de fecha y hora de Colombia, en 24 horas. */
const PARTES_24 = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'America/Bogota',
});

function partes24(iso: string): Record<string, string> | null {
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return null;
  return Object.fromEntries(PARTES_24.formatToParts(fecha).map((p) => [p.type, p.value]));
}

/** Fecha y hora en 24 horas de Colombia, como el diseño («01/12/2026 00:00»). */
export function fechaHora24(iso: string): string {
  const p = partes24(iso);
  return p ? `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}` : '';
}

/** «15/12/2026, 08:15»: fecha y hora de Colombia en 24 horas, con coma (Mi cuenta). */
export function fechaHoraComa(iso: string): string {
  const p = partes24(iso);
  return p ? `${p.day}/${p.month}/${p.year}, ${p.hour}:${p.minute}` : '';
}

/** Día, mes y hora, sin el año («14/12 22:10»): para mediciones cercanas. */
export function diaHora(iso: string): string {
  const p = partes24(iso);
  return p ? `${p.day}/${p.month} ${p.hour}:${p.minute}` : '';
}

const FECHA_LARGA = new Intl.DateTimeFormat('es-CO', {
  dateStyle: 'long',
  timeZone: 'America/Bogota',
});

/**
 * Solo la fecha, en palabras («30 de diciembre de 2026»), en la hora de Colombia: para lo que va a
 * pasar un día (un borrado, un vencimiento), donde la hora no ayuda. Para lo que ya pasó y quedó
 * registrado (creado, retirado, auditoría), `fechaHora`. `''` si la fecha no sirve.
 */
export function fechaLarga(iso: string): string {
  const fecha = new Date(iso);
  return Number.isNaN(fecha.getTime()) ? '' : FECHA_LARGA.format(fecha);
}

/** Documento como se escribe en Colombia: el NIT con su DV (`900123456-7`). */
export function documentoCompleto(cliente: Pick<Cliente, 'tipoDoc' | 'documento' | 'dv'>): string {
  const numeroDoc = cliente.dv === null ? cliente.documento : `${cliente.documento}-${cliente.dv}`;
  return `${TIPOS_DOCUMENTO[cliente.tipoDoc]} ${numeroDoc}`;
}

/**
 * Entero de un campo de texto, con o sin separadores de miles (`1.250.000`, `1 250 000`; `\s`
 * incluye el espacio duro). Los grupos tienen que ser de tres cifras y con el mismo separador:
 * `450000.00` o `12.5` no son `45000000` ni `125`, son un error. `null` si no es un entero de 0
 * en adelante: los precios son en pesos enteros y el stock en unidades.
 */
export function enteroDe(texto: string): number | null {
  const recortado = texto.trim();
  if (!/^\d+$/.test(recortado) && !/^\d{1,3}([.\s])\d{3}(?:\1\d{3})*$/.test(recortado)) {
    return null;
  }
  const limpio = recortado.replace(/[.\s]/g, '');
  if (limpio.length > 15) return null;
  const valor = Number(limpio);
  return Number.isSafeInteger(valor) ? valor : null;
}

/** El stock que exige cada estado (las mismas reglas que la API y los CHECK de la BD). */
export function problemaInventario(estado: EstadoProducto, stock: number | null): string | null {
  if (estado === 'NO_APLICA') {
    return stock === null
      ? null
      : 'Un producto sin inventario no lleva stock: deje el campo vacío.';
  }
  if (stock === null) {
    return estado === 'DISPONIBLE'
      ? 'Escriba las unidades: mayor que 0.'
      : estado === 'AGOTADO'
        ? 'Un producto agotado tiene stock 0.'
        : 'Escriba las unidades (0 o más).';
  }
  if (stock > STOCK_MAXIMO) return `El stock no puede pasar de ${numero(STOCK_MAXIMO)}.`;
  if (estado === 'AGOTADO' && stock !== 0) return 'Un producto agotado tiene stock 0.';
  if (estado === 'DISPONIBLE' && stock === 0) {
    return 'Un producto disponible tiene stock mayor que 0. Si no hay, márquelo agotado.';
  }
  return null;
}

/** Problema de un precio escrito, o `null` si sirve. */
export function problemaPrecio(precio: number | null): string | null {
  if (precio === null) return 'Escriba el precio en pesos, sin decimales.';
  if (precio < 1) return 'El precio debe ser mayor que 0.';
  if (precio > PRECIO_MAXIMO) return `El precio no puede pasar de ${pesos(PRECIO_MAXIMO)}.`;
  return null;
}

/** «Milo gerente, MILO-GR» → ['Milo gerente', 'MILO-GR'], sin vacíos ni repetidos. */
export function aliasDe(texto: string): string[] {
  const vistos = new Set<string>();
  const resultado: string[] = [];
  for (const parte of texto.split(',')) {
    const alias = parte.trim().replace(/\s+/g, ' ');
    const clave = alias.toLocaleLowerCase('es-CO');
    if (!alias || vistos.has(clave)) continue;
    vistos.add(clave);
    resultado.push(alias);
  }
  return resultado;
}

/**
 * El número de una cotización como lo ven el cliente, el PDF y el correo: «N.º 000042»
 * (`numeroVisible` de `@interoffice/shared`, con 6 cifras).
 */
export function numeroCotizacion(numero: number): string {
  return `N.º ${String(numero).padStart(6, '0')}`;
}
