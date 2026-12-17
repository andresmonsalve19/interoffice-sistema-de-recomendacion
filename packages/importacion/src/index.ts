export {
  ArchivoInvalidoError,
  LIMITES_XLSX,
  extraerPartes,
  prepararXlsx,
  type LimitesXlsx,
  type RevisionXlsx,
} from './xlsx/archivo.js';
export {
  AnalisisOcupadoError,
  leerClientesAislado,
  leerListaPreciosAislado,
  leerStockAislado,
  type OpcionesAislamiento,
} from './aislado/aislado.js';
export { FormatoExcelError, type OpcionesLectura, type Problema } from './xlsx/libro.js';
export {
  COLUMNAS_LISTA,
  FormatoListaError,
  leerListaPrecios,
  PRECIO_MAXIMO,
  type FilaLista,
  type ListaLeida,
} from './listas/leer-lista.js';
export { combinarListas, listasACsv, type FilaListas } from './listas/combinar.js';
export {
  COLUMNAS_CLIENTES,
  FormatoClientesError,
  LARGO_MAXIMO_CLIENTE,
  leerClientes,
  TIPOS_CLIENTE,
  TIPOS_DOCUMENTO,
  type ClientesLeidos,
  type FilaCliente,
  type OpcionesClientes,
  type TipoCliente,
  type TipoDocumento,
} from './clientes/leer-clientes.js';
export {
  COLUMNAS_STOCK,
  ESTADOS_STOCK,
  FormatoStockError,
  hoyEnColombia,
  LARGO_MAXIMO_STOCK,
  leerStock,
  STOCK_MAXIMO,
  type EstadoStock,
  type FilaStock,
  type OpcionesStock,
  type StockLeido,
} from './stock/leer-stock.js';
export {
  cruzarStock,
  PRODUCTOS_SIN_STOCK_NOMBRADOS,
  type ProductoConClave,
} from './stock/cruzar.js';
export {
  crearPlantilla,
  PLANTILLA_CLIENTES,
  PLANTILLA_LISTA,
  PLANTILLA_STOCK,
  PLANTILLAS,
  plantillaClientes,
  ULTIMA_FILA_PLANTILLA,
  type ColumnaPlantilla,
  type Plantilla,
} from './plantillas/plantillas.js';
export {
  crearLibroReporte,
  textoSeguro,
  type CeldaReporte,
  type HojaReporte,
} from './reportes/libro.js';
