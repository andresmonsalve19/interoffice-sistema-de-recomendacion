/**
 * Importaciones de Excel del panel (tarea 4.3). Copia los tipos de `@interoffice/shared`
 * (`importaciones.ts`) y del listado de la API (docs/03 §14); el panel no depende de ese paquete.
 */
import { ESTADOS_PRODUCTO, numero, pesos, TIPOS_CLIENTE } from './catalogo';

/** Tope del archivo en la API (`TOPE_ARCHIVO_IMPORTACION`): se revisa antes de subirlo. */
export const TOPE_ARCHIVO = 10 * 1024 * 1024;
/** Vigencia de una vista previa (`VIGENCIA_VISTA_PREVIA_MS`): después ya no se puede aplicar. */
export const VIGENCIA_VISTA_PREVIA_MS = 24 * 60 * 60 * 1000;
/** Tipo del cuerpo de la subida, el único que la API acepta. */
export const TIPO_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** Errores por fila que guarda el worker (`MAX_PROBLEMAS`); si hay más, agrega una línea. */
export const MAX_ERRORES_GUARDADOS = 1_000;
/** Largo máximo del nombre del archivo que se guarda para mostrarlo. */
export const LARGO_MAXIMO_NOMBRE = 200;
/**
 * Una subida de 10 MB por una conexión lenta tarda más que los 30 s de una consulta. La API deja
 * de recibir a los 60 s (`TOPE_RECEPCION_MS`, con un 408): se espera un poco más para leerlo.
 */
export const ESPERA_SUBIDA_MS = 65_000;

export const TIPOS_IMPORTACION = {
  CLIENTES: 'Clientes',
  STOCK: 'Stock',
  LISTA: 'Precios de una lista',
} as const;
export type TipoImportacion = keyof typeof TIPOS_IMPORTACION;

export const MODOS_IMPORTACION = {
  UPSERT: 'Agregar y actualizar',
  REEMPLAZO: 'Reemplazar',
} as const;
export type ModoImportacion = keyof typeof MODOS_IMPORTACION;

export const ESTADOS_IMPORTACION = {
  PENDIENTE: 'En cola',
  VALIDANDO: 'Revisando el archivo',
  VISTA_PREVIA: 'Por revisar',
  APLICANDO: 'Aplicando',
  COMPLETADA: 'Aplicada',
  FALLIDA: 'Falló',
  CANCELADA: 'Cancelada',
} as const;
export type EstadoImportacion = keyof typeof ESTADOS_IMPORTACION;

/** Estados en que el worker todavía trabaja: la pantalla vuelve a preguntar. */
export const ESTADOS_EN_CURSO: readonly EstadoImportacion[] = [
  'PENDIENTE',
  'VALIDANDO',
  'APLICANDO',
];

/** Plantilla de cada tipo (`GET importaciones/plantillas/:tipo`). */
export const PLANTILLAS: Record<TipoImportacion, string> = {
  CLIENTES: 'clientes',
  STOCK: 'stock',
  LISTA: 'lista',
};

export interface ResumenImportacion {
  filas: number;
  nuevos: number;
  modificados: number;
  sinCambios: number;
  quitados: number;
  correosCambiados?: number;
}

export interface ProblemaImportacion {
  fila: number | null;
  mensaje: string;
}

export type AccionCambio = 'nuevo' | 'modificado' | 'quitado';

export interface CambioImportacion {
  fila: number | null;
  accion: AccionCambio;
  id: string | null;
  etiqueta: string;
  /** `null`: el campo cambia, pero su valor es un dato personal y no se muestra. */
  campos: Record<string, { antes: unknown; despues: unknown } | null>;
}

export interface VistaPreviaImportacion {
  resumen: ResumenImportacion;
  cambios: CambioImportacion[];
  cambiosOmitidos: number;
  avisos: ProblemaImportacion[];
  huella: string;
  hoja?: string;
  titulo?: string;
}

/** El resumen más lo que agrega cada tipo al aplicar, o `{vencida: true}` si venció. */
export type ResultadoImportacion = Partial<ResumenImportacion> & {
  sesionesCerradas?: number;
  movimientos?: number;
  vencida?: boolean;
};

export interface ImportacionFila {
  id: string;
  tipo: TipoImportacion;
  modo: ModoImportacion;
  estado: EstadoImportacion;
  nombreOriginal: string;
  resultado: ResultadoImportacion | null;
  createdAt: string;
  updatedAt: string;
  lista: { id: string; numero: number; nombre: string } | null;
  actor: { id: string; nombre: string } | null;
  resumen: ResumenImportacion | null;
  cantidadErrores: number;
}

export interface ImportacionDetalle extends Omit<ImportacionFila, 'resumen' | 'cantidadErrores'> {
  preview: VistaPreviaImportacion | null;
  errores: ProblemaImportacion[] | null;
}

/**
 * Aplicar pide reautenticación salvo el stock en modo agregar, que no toca precios ni datos
 * personales (docs/03 §14, context/12 B31). La API decide; esto solo avisa antes.
 */
export function pideReautenticacion(tipo: TipoImportacion, modo: ModoImportacion): boolean {
  return modo === 'REEMPLAZO' || tipo !== 'STOCK';
}

/**
 * Qué hace cada modo, según lo que hace el worker: el stock solo cambia productos que ya existen
 * (una referencia desconocida es un error), una lista solo pone precios a productos y paquetes que
 * ya existen, y un cliente desactivado que viene en el archivo se reactiva.
 */
export function explicacionModo(tipo: TipoImportacion, modo: ModoImportacion): string {
  if (tipo === 'STOCK') {
    return 'Actualiza el stock de los productos del archivo, que ya deben existir; los demás no cambian.';
  }
  if (tipo === 'LISTA') {
    return modo === 'UPSERT'
      ? 'Agrega o cambia el precio de los productos y paquetes del archivo, que ya deben existir; los demás precios quedan igual.'
      : 'Además, quita de la lista los precios que no estén en el archivo.';
  }
  return modo === 'UPSERT'
    ? 'Agrega los clientes nuevos y actualiza los que cambiaron (un cliente desactivado que venga en el archivo se reactiva); los demás quedan igual.'
    : 'Además, desactiva los clientes activos que no estén en el archivo.';
}

/** Hasta cuándo se puede aplicar una vista previa (24 h desde que quedó lista). */
export function venceEn(updatedAt: string): Date {
  return new Date(Date.parse(updatedAt) + VIGENCIA_VISTA_PREVIA_MS);
}

/** Problema de un archivo antes de subirlo, o `null` si se puede subir. */
export function problemaArchivo(archivo: Pick<File, 'name' | 'size'> | null): string | null {
  if (!archivo) return 'Elija el archivo.';
  if (!/\.xlsx$/i.test(archivo.name)) return 'El archivo debe ser de Excel (.xlsx).';
  if (archivo.size === 0) return 'El archivo está vacío.';
  if (archivo.size > TOPE_ARCHIVO) return 'El archivo pasa de 10 MB.';
  return null;
}

/**
 * Nombre del archivo para la API: sin rutas, sin caracteres de control ni invisibles (U+202E
 * disfraza la extensión, y la API los rechaza) y dentro del largo que guarda, sin partir un
 * carácter en dos.
 */
export function nombreParaSubir(nombre: string): string {
  const base = (nombre.split(/[\\/]/).pop() ?? '').replace(/[\p{C}\u2800]/gu, '').trim();
  return Array.from(base || 'archivo.xlsx')
    .slice(0, LARGO_MAXIMO_NOMBRE)
    .join('');
}

const NOMBRES_CAMPO: Record<string, string> = {
  tipo: 'Tipo',
  dv: 'DV',
  nombre: 'Nombre',
  correo: 'Correo',
  lista: 'Lista',
  activo: 'Activo',
  precio: 'Precio',
  estado: 'Estado',
  stock: 'Stock',
  disponibleDesde: 'Disponible desde',
  notaStock: 'Nota de stock',
};

export function nombreCampo(campo: string): string {
  return NOMBRES_CAMPO[campo] ?? campo;
}

/** Un valor de antes o de después, como se lee en la tabla de cambios. */
export function textoValor(campo: string, valor: unknown): string {
  if (valor === null || valor === undefined || valor === '') return 'vacío';
  if (typeof valor === 'boolean') return valor ? 'Sí' : 'No';
  if (typeof valor === 'number') {
    if (campo === 'precio') return pesos(valor);
    if (campo === 'lista') return `Lista ${valor}`;
    return numero(valor);
  }
  if (typeof valor === 'string') {
    if (campo === 'tipo' && valor in TIPOS_CLIENTE) {
      return TIPOS_CLIENTE[valor as keyof typeof TIPOS_CLIENTE];
    }
    if (campo === 'estado' && valor in ESTADOS_PRODUCTO) {
      return ESTADOS_PRODUCTO[valor as keyof typeof ESTADOS_PRODUCTO];
    }
    return valor;
  }
  return JSON.stringify(valor);
}

/** «Fila 12» o, para lo que no está en el archivo (un reemplazo), «Fuera del archivo». */
export function textoFila(fila: number | null): string {
  return fila === null ? 'Fuera del archivo' : `Fila ${numero(fila)}`;
}

function plural(cantidad: number, singular: string, varios: string): string {
  return `${numero(cantidad)} ${cantidad === 1 ? singular : varios}`;
}

/**
 * Resumen de una línea para el listado, según el estado: la vista previa de una importación que
 * no se aplicó (cancelada, vencida o fallida) no se muestra como si hubiera cambiado algo.
 */
export function resumenCorto(
  estado: EstadoImportacion,
  resumen: ResumenImportacion | null,
  cantidadErrores: number,
): string | null {
  switch (estado) {
    case 'PENDIENTE':
    case 'VALIDANDO':
    case 'APLICANDO':
      return null;
    case 'CANCELADA':
      return 'Sin aplicar';
    case 'FALLIDA':
      return 'Falló: no se aplicó nada';
    case 'COMPLETADA':
      // Diseño: «38 cambios».
      return resumen ? textoCambios(resumen) : 'Aplicada';
    case 'VISTA_PREVIA':
      // El worker guarda hasta `MAX_PROBLEMAS` errores y una línea final «Y N más.».
      if (cantidadErrores > MAX_ERRORES_GUARDADOS) {
        return `Más de ${numero(MAX_ERRORES_GUARDADOS)} errores`;
      }
      if (cantidadErrores > 0) return plural(cantidadErrores, 'error', 'errores');
      return resumen ? `Por aplicar: ${textoCambios(resumen).toLowerCase()}` : null;
  }
}

function textoCambios(resumen: ResumenImportacion): string {
  const total = totalCambios(resumen);
  return total > 0 ? plural(total, 'cambio', 'cambios') : 'Sin cambios';
}

/** Lo que cambia: nuevos, modificados y quitados (o desactivados). */
export function totalCambios(resumen: Partial<ResumenImportacion>): number {
  return (resumen.nuevos ?? 0) + (resumen.modificados ?? 0) + (resumen.quitados ?? 0);
}

/**
 * Nombres de las cifras del resumen según lo que se importa (diseño: «precios nuevos», «precios
 * que cambian»). El stock no crea ni quita: solo cambia productos que ya existen.
 */
export const NOMBRES_CIFRAS: Record<
  TipoImportacion,
  { nuevos: string | null; modificados: string; quitados: string | null }
> = {
  LISTA: {
    nuevos: 'precios nuevos',
    modificados: 'precios que cambian',
    quitados: 'precios que se quitan',
  },
  STOCK: { nuevos: null, modificados: 'productos que cambian', quitados: null },
  CLIENTES: {
    nuevos: 'clientes nuevos',
    modificados: 'clientes que cambian',
    quitados: 'clientes que se desactivan',
  },
};

/** Adónde lleva «Ver …» tras aplicar (diseño: «Ver la lista 2»; context/12 B94 punto 13). */
export function destinoResultado(
  tipo: TipoImportacion,
  lista: { id: string; numero: number } | null,
): { href: string; texto: string } {
  if (tipo === 'LISTA' && lista) {
    return {
      href: `/listas/${encodeURIComponent(lista.id)}`,
      texto: `Ver la lista ${lista.numero}`,
    };
  }
  if (tipo === 'CLIENTES') return { href: '/clientes', texto: 'Ver clientes' };
  return { href: '/productos', texto: 'Ver productos' };
}

/**
 * La frase del resultado (diseño: «15 precios de la lista 2 cambiaron. La IA ya cotiza con
 * ellos.»). La IA lee los precios de la BD al cotizar; la frase va solo con los precios.
 */
export function textoResultado(
  tipo: TipoImportacion,
  resultado: Partial<ResumenImportacion>,
  numeroLista: number | null,
): string {
  const total = totalCambios(resultado);
  if (tipo === 'LISTA') {
    const deLista = numeroLista === null ? '' : ` de la lista ${numeroLista}`;
    if (total === 0) return `No cambió ningún precio${deLista}.`;
    return `${plural(total, 'precio', 'precios')}${deLista} ${total === 1 ? 'cambió' : 'cambiaron'}. La IA ya cotiza con ${total === 1 ? 'él' : 'ellos'}.`;
  }
  if (tipo === 'STOCK') {
    if (total === 0) return 'No cambió el stock de ningún producto.';
    return `Cambió el stock de ${plural(total, 'producto', 'productos')}.`;
  }
  if (total === 0) return 'No cambió ningún cliente.';
  return `${plural(total, 'cliente', 'clientes')}: ${total === 1 ? 'se agregó, cambió o desactivó' : 'se agregaron, cambiaron o desactivaron'}.`;
}
