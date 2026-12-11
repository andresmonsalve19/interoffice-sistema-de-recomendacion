export {
  ArchivoInvalidoError,
  LIMITES_XLSX,
  extraerPartes,
  prepararXlsx,
  type LimitesXlsx,
} from './xlsx/archivo.js';
export { FormatoExcelError, type OpcionesLectura, type Problema } from './xlsx/libro.js';
export {
  FormatoListaError,
  leerListaPrecios,
  PRECIO_MAXIMO,
  type FilaLista,
  type ListaLeida,
} from './listas/leer-lista.js';
export { combinarListas, listasACsv, type FilaListas } from './listas/combinar.js';
export {
  COLUMNAS_CLIENTES,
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
