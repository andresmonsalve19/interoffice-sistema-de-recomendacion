import { diaSiguiente, esUuid } from './filtros';

/** Lo que devuelve `admin-api/auditoria` (3.3), con el cursor opaco de la página siguiente. */
export interface FilaAuditoria {
  id: string;
  fecha: string;
  accion: string;
  entidad: string;
  entidadId: string | null;
  actor: { id: string; nombre: string } | null;
  antes: unknown;
  despues: unknown;
  ip: string | null;
}

export interface RespuestaAuditoria {
  filas: FilaAuditoria[];
  siguiente: string | null;
}

/** Las entidades que la API audita (`CAMPOS_AUDITABLES` de `@interoffice/db`), en español. */
export const NOMBRE_ENTIDAD: Record<string, string> = {
  AdminUser: 'Administrador',
  Category: 'Categoría',
  Product: 'Producto',
  ProductImage: 'Imagen de producto',
  ProductBundle: 'Paquete',
  PriceList: 'Lista de precios',
  TextoLegal: 'Texto legal',
  PriceListItem: 'Precio',
  Client: 'Cliente',
  ImportJob: 'Importación',
  AIProviderConfig: 'Clave de IA',
  AgentConfig: 'Configuración de agente',
  PromptVersion: 'Versión de prompt',
  ImprovementProposal: 'Propuesta del optimizador',
  BudgetConfig: 'Presupuesto de IA',
  SalesConfig: 'Ajustes de comercial',
  Conversation: 'Conversación',
  Quote: 'Cotización',
  Feedback: 'Retroalimentación',
  Tablero: 'Tablero del Inicio',
  Semilla: 'Datos de prueba',
  Sesiones: 'Sesiones',
  SuccessCase: 'Caso de la memoria',
  EvalRun: 'Evaluación',
  ModelPricing: 'Precio de modelo',
  PrecioDescartado: 'Precio sugerido',
};

export function nombreEntidad(entidad: string): string {
  return NOMBRE_ENTIDAD[entidad] ?? entidad;
}

/** Formato de la acción que acepta la API (`producto.editado`, `SEED_FICTICIO`). */
export const PATRON_ACCION = /^[A-Za-z_]+(\.[A-Za-z_]+)*$/;

/**
 * Las acciones que registran la API, el worker y la semilla, en español. Una que no esté aquí
 * (una nueva, o una que llegó en la dirección) se muestra tal cual.
 */
export const NOMBRE_ACCION: Record<string, string> = {
  'admin.login': 'Ingreso al panel',
  'admin.login_fallido': 'Ingreso fallido',
  'admin.acceso_bloqueado': 'Acceso bloqueado por intentos',
  'admin.logout': 'Salida del panel',
  'admin.logout_todas': 'Cierre de todas las sesiones',
  'admin.sesion_cerrada': 'Cierre de otra sesión',
  'admin.sesiones_cerradas': 'Sesiones cerradas desde la consola',
  'sesiones.cerradas_todas': 'Cierre de todas las sesiones del sitio (consola)',
  'admin.reautenticacion': 'Confirmación de identidad',
  'admin.creado': 'Administrador creado',
  'admin.editado': 'Administrador editado',
  'admin.desbloqueado': 'Administrador desbloqueado',
  'admin.restablecido': 'Acceso restablecido',
  'admin.contrasena_cambiada': 'Contraseña cambiada',
  'admin.codigos_regenerados': 'Códigos de respaldo nuevos',
  'admin.totp_enrolamiento_iniciado': 'Inicio del enrolamiento del autenticador',
  'admin.totp_activado': 'Autenticador activado',
  'categoria.creada': 'Categoría creada',
  'categoria.editada': 'Categoría editada',
  'categoria.borrada': 'Categoría borrada',
  'producto.creado': 'Producto creado',
  'producto.editado': 'Producto editado',
  'producto.borrado': 'Producto borrado',
  'producto.inventario': 'Inventario cambiado',
  'imagen.agregada': 'Imagen agregada',
  'imagen.editada': 'Imagen editada',
  'imagen.borrada': 'Imagen borrada',
  'paquete.creado': 'Paquete creado',
  'paquete.editado': 'Paquete editado',
  'paquete.borrado': 'Paquete borrado',
  'lista.creada': 'Lista creada',
  'lista.editada': 'Lista editada',
  'lista.borrada': 'Lista borrada',
  'precio.creado': 'Precio creado',
  'precio.cambiado': 'Precio cambiado',
  'precio.quitado': 'Precio quitado',
  'cliente.creado': 'Cliente creado',
  'cliente.registrado': 'Cliente registrado desde el sitio',
  'cliente.autorizacion_aceptada': 'Cliente aceptó la autorización de datos',
  'cliente.seguimiento_retirado': 'Seguimiento comercial retirado',
  'cliente.editado': 'Cliente editado',
  'cliente.codigos_liberados': 'Códigos del cliente liberados',
  'cliente.contrasena_creada': 'Contraseña del cliente creada',
  'cliente.contrasena_borrada': 'Contraseña del cliente borrada',
  'cliente.intentos_liberados': 'Intentos del cliente liberados',
  'cliente.suprimido': 'Cliente suprimido',
  'importacion.subida': 'Importación subida',
  'importacion.aprobada': 'Importación aprobada',
  'importacion.aprobacion_revertida': 'Aprobación de importación revertida',
  'importacion.aplicada': 'Importación aplicada',
  'importacion.cancelada': 'Importación descartada',
  'importacion.fallida': 'Importación fallida',
  'importacion.interrumpida': 'Importación interrumpida',
  'importacion.vencida': 'Importación vencida',
  'clave_ia.registrada': 'Clave de IA registrada',
  'clave_ia.reemplazada': 'Clave de IA reemplazada',
  'clave_ia.quitada': 'Clave de IA quitada',
  'agente_ia.configurado': 'Agente configurado',
  'agente_ia.editado': 'Agente editado',
  'agente_ia.prompt_cambiado': 'Prompt del agente cambiado',
  'agente_ia.probado': 'Agente probado',
  'prompt.creado': 'Prompt creado',
  'prompt.editado': 'Prompt editado',
  'prompt.activado': 'Prompt activado',
  'prompt.archivado': 'Prompt archivado',
  'prompt.borrado': 'Prompt borrado',
  'prompt.propuesto': 'Prompt propuesto por el optimizador',
  'prompt.descartado': 'Prompt descartado',
  'prompt.vuelto_atras': 'Vuelta a la versión anterior',
  'propuesta.creada': 'Propuesta creada',
  'propuesta.aprobada': 'Propuesta aprobada',
  'propuesta.rechazada': 'Propuesta rechazada',
  'optimizador.sin_propuesta': 'Optimizador sin propuesta',
  'presupuesto_ia.creado': 'Presupuesto de IA creado',
  'presupuesto_ia.cambiado': 'Presupuesto de IA cambiado',
  'ajustes_comercial.creados': 'Copia de cotizaciones configurada',
  'ajustes_comercial.cambiados': 'Copia de cotizaciones cambiada',
  'ajustes.destinatarios_cambiados': 'Destinatarios de un correo cambiados',
  'ajustes.asesores_cambiados': 'Asesores comerciales cambiados',
  'texto_legal.publicado': 'Texto legal publicado',
  'conversacion.consultada': 'Conversación consultada',
  'tablero.clientes_consultados': 'Listas de clientes del tablero consultadas',
  'tablero.descargado': 'Tablero descargado en Excel',
  'conversacion.anonimizada': 'Conversación anonimizada',
  'conversaciones.retencion': 'Conversaciones borradas por antigüedad',
  'caso.creado': 'Caso de la memoria creado',
  'caso.retirado': 'Caso de la memoria retirado',
  'caso.borrado': 'Caso de la memoria borrado',
  'evaluacion.preparada': 'Evaluación preparada',
  'evaluacion.iniciada': 'Evaluación iniciada',
  'evaluacion.cancelada': 'Evaluación cancelada',
  'precio_modelo.creado': 'Precio de modelo registrado',
  'precio_sugerido.descartado': 'Precio sugerido descartado',
  'cotizacion.consultada': 'Cotización consultada',
  'cotizacion.venta_cambiada': 'Venta de la cotización cambiada',
  'retroalimentacion.consultada': 'Retroalimentación consultada',
  SEED_FICTICIO: 'Carga de datos de prueba',
};

export function nombreAccion(accion: string): string {
  return NOMBRE_ACCION[accion] ?? accion;
}

/** Los campos que guarda la auditoría (`CAMPOS_AUDITABLES`), en español; otro, tal cual. */
export const NOMBRE_CAMPO: Record<string, string> = {
  accionAlTope: 'Al llegar al tope',
  activo: 'Activo',
  agente: 'Agente',
  alertasPct: 'Alertas (%)',
  alias: 'Alias',
  alt: 'Texto alternativo',
  asesores: 'Asesores comerciales',
  atributos: 'Atributos',
  autor: 'Autor',
  basePromptVersionId: 'Versión de prompt base',
  borradas: 'Conversaciones borradas',
  bundleId: 'Paquete',
  casosBorrados: 'Casos borrados',
  categoryId: 'Categoría',
  codigo: 'Código',
  codigosFallidos: 'Códigos equivocados',
  codigosPedidos: 'Códigos pedidos',
  conversationId: 'Conversación',
  correoCambiado: 'Correo cambiado',
  correosCambiados: 'Correos cambiados',
  creadasAntesDe: 'Creadas antes de',
  descripcion: 'Descripción',
  disponibleDesde: 'Disponible desde',
  enrolarAntesDe: 'Enrolar antes de',
  esDefault: 'Lista por defecto',
  estado: 'Estado',
  familia: 'Familia',
  filas: 'Filas',
  huella: 'Huella',
  keyVersion: 'Versión de la clave',
  maxTokens: 'Máximo de tokens',
  modelo: 'Modelo',
  modeloRespaldo: 'Modelo de respaldo',
  modificados: 'Modificados',
  modo: 'Modo',
  motivo: 'Motivo',
  nombre: 'Nombre',
  nota: 'Nota',
  notaStock: 'Nota de inventario',
  nuevos: 'Nuevos',
  numero: 'Número',
  orden: 'Orden',
  origen: 'Origen',
  path: 'Archivo',
  precio: 'Precio',
  priceListId: 'Lista de precios',
  productId: 'Producto',
  productos: 'Productos',
  promptVersionId: 'Versión de prompt',
  proveedor: 'Proveedor',
  proveedorRespaldo: 'Proveedor de respaldo',
  quitados: 'Quitados',
  referencia: 'Referencia',
  requiereOtp: 'Pide código al correo',
  resultado: 'Resultado',
  sinCambios: 'Sin cambios',
  slug: 'Identificador en la dirección',
  stock: 'Inventario',
  temperatura: 'Temperatura',
  tipo: 'Tipo',
  tipoDoc: 'Tipo de documento',
  topeMensualUsd: 'Tope mensual (USD)',
  totpActivadoAt: 'Autenticador activado el',
  valor: 'Valor',
  version: 'Versión',
  vigencia: 'Vigencia',
};

export function nombreCampo(campo: string): string {
  return NOMBRE_CAMPO[campo] ?? campo;
}
/** Formato de la entidad que acepta la API. */
export const PATRON_ENTIDAD = /^[A-Za-z]+$/;

/** Colombia no tiene horario de verano: el día empieza a las 00:00 de UTC−5. */
const DESFASE_COLOMBIA = '-05:00';

/**
 * Días de Colombia → los instantes que pide la API (`desde` incluido, `hasta` excluido): el
 * «hasta» que escribe la persona es el último día que quiere ver, entero.
 */
export function rangoAuditoria(desde: string, hasta: string): { desde: string; hasta: string } {
  return {
    desde: desde ? `${desde}T00:00:00${DESFASE_COLOMBIA}` : '',
    hasta: hasta ? `${diaSiguiente(hasta)}T00:00:00${DESFASE_COLOMBIA}` : '',
  };
}

export interface Cambio {
  campo: string;
  antes: unknown;
  despues: unknown;
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor);
}

/**
 * Los campos que cambiaron entre `antes` y `despues`. Al crear, todos los de `despues`; al
 * borrar, todos los de `antes`. Si alguno no es un objeto (un registro raro), se muestran
 * completos con el campo «valor».
 */
export function cambios(antes: unknown, despues: unknown): Cambio[] {
  if (antes === null && despues === null) return [];
  if (!(antes === null || esObjeto(antes)) || !(despues === null || esObjeto(despues))) {
    return [{ campo: 'valor', antes, despues }];
  }
  const campos = new Set([...Object.keys(antes ?? {}), ...Object.keys(despues ?? {})]);
  const lista: Cambio[] = [];
  for (const campo of campos) {
    const previo = antes ? antes[campo] : undefined;
    const nuevo = despues ? despues[campo] : undefined;
    if (antes && despues && JSON.stringify(previo) === JSON.stringify(nuevo)) continue;
    lista.push({ campo, antes: previo, despues: nuevo });
  }
  return lista;
}

const LARGO_VALOR = 200;

/** Una fecha y hora completa en UTC, como la guarda el registro (`toISOString`). */
const PATRON_FECHA_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const FECHA_HORA = new Intl.DateTimeFormat('es-CO', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'America/Bogota',
});

/** Un valor del registro como texto corto: nunca se interpreta como HTML (React lo escapa). */
export function valorLegible(valor: unknown): string {
  if (valor === undefined) return '(no estaba)';
  if (valor === null) return '(vacío)';
  if (typeof valor === 'boolean') return valor ? 'sí' : 'no';
  // Las fechas, en la hora de Colombia y no en UTC.
  if (typeof valor === 'string' && PATRON_FECHA_ISO.test(valor)) {
    const fecha = new Date(valor);
    if (!Number.isNaN(fecha.getTime())) return FECHA_HORA.format(fecha);
  }
  const texto = typeof valor === 'string' ? valor : JSON.stringify(valor);
  return texto.length > LARGO_VALOR ? `${texto.slice(0, LARGO_VALOR)}…` : texto;
}

const RUTAS: Record<string, string> = {
  Product: '/productos',
  PriceList: '/listas',
  Client: '/clientes',
  Conversation: '/conversaciones',
  Quote: '/cotizaciones',
};

/** La ficha del panel de la entidad auditada, si tiene una y el id es un UUID. */
export function rutaEntidad(entidad: string, entidadId: string | null): string | null {
  const base = RUTAS[entidad];
  return base && entidadId && esUuid(entidadId) ? `${base}/${entidadId}` : null;
}
