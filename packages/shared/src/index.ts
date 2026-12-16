export { LARGO_MAXIMO_NOTA_STOCK, PRECIO_MAXIMO, STOCK_MAXIMO } from './catalogo.js';
export { buzonDe, esCorreoValido, LARGO_MAXIMO_CORREO, normalizarCorreo } from './correo.js';
export {
  alertasAlcanzadas,
  COLA_ALERTAS_GASTO,
  DESFASE_COLOMBIA_MS,
  mesEnColombia,
  TECHO_DEGRADAR,
  techoDegradar,
  topeAlcanzado,
} from './gasto.js';
export { DIGITOS_MAXIMOS_DOCUMENTO, normalizarDocumento } from './documentos/documento.js';
export { calcularDvNit, esNitValido } from './documentos/nit.js';
export {
  ANOTAR_USO_SESION_MS,
  INACTIVIDAD_SESION_CLIENTE_MS,
  MAX_CONTRASENA_CLIENTE,
  MIN_CONTRASENA_CLIENTE,
  RUTA_RESTABLECER,
  TEXTO_HABEAS_DATA,
  VERSION_HABEAS_DATA,
  VIGENCIA_ENLACE_RECUPERACION_MIN,
  type EstadoIdentificacion,
  type SesionCliente,
} from './identificacion.js';
export { enmascararCorreo, enmascararDocumento } from './mascaras.js';
export {
  COLA_ANALIZAR,
  COLA_APLICAR,
  COLA_LIMPIAR,
  MAX_CAMBIOS_VISTA_PREVIA,
  MAX_IMPORTACIONES_EN_CURSO,
  MAX_IMPORTACIONES_POR_ADMIN,
  MAX_SUBIDAS_POR_HORA,
  NOMBRE_ARCHIVO_IMPORTACION,
  OPCIONES_COLA_IMPORTACION,
  TOPE_ARCHIVO_IMPORTACION,
  VIGENCIA_VISTA_PREVIA_MS,
  type AccionImportacion,
  type CambioImportacion,
  type ProblemaImportacion,
  type ResumenImportacion,
  type TrabajoAnalisis,
  type TrabajoAplicacion,
  type VistaPreviaImportacion,
} from './importaciones.js';
export { LARGO_MAXIMO_COMENTARIO, type ValorRetroalimentacion } from './retroalimentacion.js';
export { quitarInvisibles, tieneInvisibles } from './texto.js';
export {
  MARCA_CORREO,
  MARCA_NUMERO,
  numerosLargos,
  ocultarDatosPersonales,
  quitarDatosPersonales,
} from './datos-personales.js';
export {
  citarPolitica,
  POLITICAS,
  SUBTEMAS_POLITICA,
  TEMAS_POLITICA,
  type CitaPolitica,
  type Politica,
  type SubtemaPolitica,
  type TemaPolitica,
} from './politicas.js';
export {
  CORREO_COMERCIAL,
  DIRECCION_BODEGA,
  enlaceTelefono,
  enlaceWhatsApp,
  HORARIO_COMERCIAL,
  RAZON_SOCIAL,
  SITIO_WEB,
  TELEFONOS_COMERCIAL,
} from './contacto.js';
export {
  COLA_AVISO_COPIA_COMERCIAL,
  COLA_ENVIAR_COTIZACION,
  DIGITOS_NUMERO_COTIZACION,
  MAX_UNIDADES_LINEA,
  NOTA_CONFIRMACION,
  numeroVisible,
  OPCIONES_COLA_AVISO_COPIA,
  OPCIONES_COLA_COTIZACION,
  pesos,
  TEXTO_SOBRE_STOCK,
  totalesDe,
  type CarritoCliente,
  type CotizacionCreada,
  type DestinoCotizacion,
  type LineaCarritoCliente,
  type MotivoConfirmacion,
  type MotivoRechazoCarrito,
  type TotalesCotizacion,
  type TrabajoAvisoCopiaComercial,
  type TrabajoEnvioCotizacion,
} from './cotizacion.js';
export {
  AVISO_BORRADO_CASOS_DIAS,
  COLA_RETENCION_CONVERSACIONES,
  conIva,
  CRON_RETENCION_CONVERSACIONES,
  fechaBorradoConversacion,
  limiteBorradoHasta,
  ZONA_RETENCION_CONVERSACIONES,
  ivaDe,
  LARGO_MAXIMO_MENSAJE_CHAT,
  limiteRetencionConversaciones,
  MAX_IDS_TARJETAS,
  RETENCION_CONVERSACIONES_DIAS,
  RETENCION_CONVERSACIONES_MS,
  TASA_IVA,
  type EstadoProducto,
  type TarjetaProducto,
} from './asesor.js';
export { idsParaTarjetas, type LlamadaVista, posicionDeReferencia } from './tarjetas.js';
