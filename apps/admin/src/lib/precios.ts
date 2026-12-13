import { type Agente, AGENTE, errorDeModelo, esProveedor, type Proveedor } from './ia';

/** Lo que responde `GET /admin-api/ia/precios` (tarea 5.5). Los dólares vienen como texto. */
export type EstadoPrecio = 'VIGENTE' | 'PROGRAMADO' | 'ANTERIOR';

export interface PrecioModelo {
  id: string;
  proveedor: Proveedor;
  modelo: string;
  usdPorMTokIn: string;
  usdPorMTokOut: string;
  usdPorMTokCacheLectura: string | null;
  usdPorMTokCacheEscritura: string | null;
  vigenteDesde: string;
  estado: EstadoPrecio;
}

export type UsoDeModelo =
  { tipo: 'AGENTE' | 'RESPALDO'; agente: Agente } | { tipo: 'ECONOMICO' } | { tipo: 'EMBEDDINGS' };

export interface ListadoPrecios {
  precios: PrecioModelo[];
  sinPrecio: { proveedor: Proveedor; modelo: string; usos: UsoDeModelo[] }[];
}

export const NOMBRE_ESTADO_PRECIO: Record<EstadoPrecio, string> = {
  VIGENTE: 'Vigente',
  PROGRAMADO: 'Programado',
  ANTERIOR: 'Anterior',
};

/** Dónde se usa un modelo, en palabras: «Asesor de ventas (respaldo)». */
export function nombreUso(uso: UsoDeModelo): string {
  switch (uso.tipo) {
    case 'AGENTE':
      return AGENTE[uso.agente].nombre;
    case 'RESPALDO':
      return `${AGENTE[uso.agente].nombre} (respaldo)`;
    case 'ECONOMICO':
      return 'Modelo económico del tope';
    case 'EMBEDDINGS':
      return 'Búsqueda del catálogo (embeddings)';
  }
}

/** Como la API: de 0 a 10 000 dólares por millón de tokens, con hasta 6 decimales. */
export const MAX_PRECIO_USD = 10_000;
const PRECIO = /^\d+(?:[.,]\d{1,6})?$/;

/** Los campos llevan el nombre de la API, para poner junto a cada uno el error que devuelva. */
export interface ValoresPrecio {
  proveedor: string;
  modelo: string;
  usdPorMTokIn: string;
  usdPorMTokOut: string;
  /** Vacíos: sin precio propio de la caché (se cobra como entrada). */
  usdPorMTokCacheLectura: string;
  usdPorMTokCacheEscritura: string;
  /** `AAAA-MM-DDTHH:mm` (campo `datetime-local`) en la hora de Colombia; vacío: desde ya. */
  vigenteDesde: string;
}

export interface DatosPrecio {
  proveedor: Proveedor;
  modelo: string;
  usdPorMTokIn: number;
  usdPorMTokOut: number;
  usdPorMTokCacheLectura: number | null;
  usdPorMTokCacheEscritura: number | null;
  vigenteDesde?: string;
}

/** Colombia no cambia de hora: siempre UTC−5. */
const DESFASE_COLOMBIA = '-05:00';
const FECHA_LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

function precio(texto: string, obligatorio: boolean): { valor: number | null; error?: string } {
  const limpio = texto.trim();
  if (limpio === '') {
    return obligatorio ? { valor: null, error: 'Escriba el precio.' } : { valor: null };
  }
  if (!PRECIO.test(limpio)) {
    return {
      valor: null,
      error: 'Escriba el precio en dólares, con hasta 6 decimales y sin puntos de miles.',
    };
  }
  const valor = Number(limpio.replace(',', '.'));
  if (valor > MAX_PRECIO_USD) {
    return { valor: null, error: 'El precio no puede pasar de US$ 10.000 por millón de tokens.' };
  }
  return { valor };
}

/**
 * Valida el formulario de un precio como la API. La vigencia no puede quedar en el pasado (la
 * API lo revisa con su reloj); aquí solo se arma la fecha con la hora de Colombia.
 */
export function validarPrecio(
  valores: ValoresPrecio,
): { datos: DatosPrecio } | { errores: Partial<Record<keyof ValoresPrecio, string>> } {
  const errores: Partial<Record<keyof ValoresPrecio, string>> = {};
  const modelo = valores.modelo.trim();
  if (!esProveedor(valores.proveedor)) errores.proveedor = 'Elija el proveedor.';
  const errorModelo = errorDeModelo(valores.proveedor, modelo);
  if (errorModelo) errores.modelo = errorModelo;
  const entrada = precio(valores.usdPorMTokIn, true);
  const salida = precio(valores.usdPorMTokOut, true);
  const lectura = precio(valores.usdPorMTokCacheLectura, false);
  const escritura = precio(valores.usdPorMTokCacheEscritura, false);
  if (entrada.error) errores.usdPorMTokIn = entrada.error;
  if (salida.error) errores.usdPorMTokOut = salida.error;
  if (lectura.error) errores.usdPorMTokCacheLectura = lectura.error;
  if (escritura.error) errores.usdPorMTokCacheEscritura = escritura.error;
  const vigencia = valores.vigenteDesde.trim();
  if (vigencia !== '' && !FECHA_LOCAL.test(vigencia)) {
    errores.vigenteDesde = 'Escriba la fecha y la hora, o deje el campo vacío para que rija ya.';
  }

  if (
    Object.keys(errores).length > 0 ||
    !esProveedor(valores.proveedor) ||
    entrada.valor === null ||
    salida.valor === null
  ) {
    return { errores };
  }
  return {
    datos: {
      proveedor: valores.proveedor,
      modelo,
      usdPorMTokIn: entrada.valor,
      usdPorMTokOut: salida.valor,
      usdPorMTokCacheLectura: lectura.valor,
      usdPorMTokCacheEscritura: escritura.valor,
      ...(vigencia === '' ? {} : { vigenteDesde: `${vigencia}:00${DESFASE_COLOMBIA}` }),
    },
  };
}

const USD_POR_MTOK = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'USD',
  currencyDisplay: 'code',
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});

/** Un precio de la API («0.15») como se lee en Colombia: «USD 0,15». */
export function textoPrecio(valor: string): string {
  const numero = Number(valor);
  return Number.isFinite(numero) ? USD_POR_MTOK.format(numero) : valor;
}
