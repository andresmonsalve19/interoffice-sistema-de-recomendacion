/**
 * Qué se guarda de un cambio en `AuditLog.antes` y `AuditLog.despues` (docs/03 §5).
 *
 * La tabla es inmutable y la Ley 1581 exige poder suprimir datos personales: por eso se usa
 * una **lista permitida** por entidad. Un campo que no esté aquí no llega a la auditoría,
 * aunque el código le pase la fila entera. Nunca se agregan secretos, hashes, documentos,
 * correos ni teléfonos (las excepciones, en `Ajuste`, son el contacto de la empresa y los
 * destinatarios de los correos, que llegan enmascarados). Cada módulo que audite una entidad nueva (3.4 en adelante) agrega su
 * lista aquí, con revisión de auditor-seguridad.
 */
export const CAMPOS_AUDITABLES = {
  AdminUser: ['nombre', 'activo', 'totpActivadoAt', 'enrolarAntesDe'],
  // Catálogo (3.4): datos de la empresa, sin datos personales.
  Category: ['slug', 'nombre', 'orden'],
  Product: [
    'codigo',
    'referencia',
    'nombre',
    'familia',
    /** Los alias, separados por ` | ` (lo arma el servicio). */
    'alias',
    'tipo',
    'categoryId',
    'descripcion',
    /** Los atributos en JSON (lo arma el servicio): llegan a la IA. */
    'atributos',
    'estado',
    'stock',
    'disponibleDesde',
    'notaStock',
    'activo',
  ],
  ProductImage: ['productId', 'path', 'alt', 'orden'],
  /** `productos`: los ids que lo forman, separados por comas (lo arma el servicio). */
  ProductBundle: ['clave', 'nombre', 'productos'],
  PriceList: ['numero', 'nombre', 'descripcion', 'vigencia', 'esDefault', 'requiereOtp'],
  PriceListItem: ['priceListId', 'productId', 'bundleId', 'precio'],
  // Clientes (3.4): sin nombre, documento, DV ni correo. El nombre de una persona natural es un
  // dato personal y la auditoría no se puede suprimir (Ley 1581); el id basta para seguirlo.
  // `correoCambiado`: si el correo (al que va el OTP de la lista 2) cambió, sin el correo.
  // `codigosFallidos` y `codigosPedidos`: lo que liberó el admin del tope de códigos (tarea 4.2,
  // hasta la 0.11; quedan para leer las entradas viejas).
  // `tieneContrasena`, `intentosFallidos` y `sesionesCerradas`: la contraseña del cliente
  // (ADR-036). Si tiene una o no, nunca el hash.
  Client: [
    'tipo',
    'tipoDoc',
    'priceListId',
    'activo',
    'origen',
    'correoCambiado',
    'codigosFallidos',
    'codigosPedidos',
    'tieneContrasena',
    'intentosFallidos',
    'sesionesCerradas',
    // Las versiones de las autorizaciones que aceptó (prueba del consentimiento), sin fechas.
    'habeasDataVersion',
    'seguimientoVersion',
  ],
  // Importaciones (3.5): sin el nombre del archivo, que lo escribe quien lo arma, ni las filas.
  // Los conteos los arma el worker con el resumen del plan.
  ImportJob: [
    'tipo',
    'modo',
    'estado',
    'priceListId',
    'archivoSha256',
    'filas',
    'nuevos',
    'modificados',
    'sinCambios',
    'quitados',
    'correosCambiados',
  ],
  // IA (4.4). La clave, ni cifrada ni en claro, nunca llega aquí: solo sus últimos 4 caracteres,
  // que ya se muestran en el panel, y la versión de la llave maestra con que se cifró.
  AIProviderConfig: ['proveedor', 'last4', 'keyVersion', 'activo'],
  AgentConfig: [
    'agente',
    'proveedor',
    'modelo',
    'temperatura',
    'maxTokens',
    'proveedorRespaldo',
    'modeloRespaldo',
    'promptVersionId',
    /** La prueba desde el panel: `principal`, `respaldo` o el código del error (tarea 5.1). */
    'resultado',
    /** La prueba se hizo con el modelo económico del tope (5.5), no con el del agente. */
    'economico',
  ],
  // El texto del prompt no se guarda (puede ser largo y se recortaría): su huella SHA-256 dice
  // qué versión exacta se activó; el texto sigue en `PromptVersion`, que no se borra al activar.
  PromptVersion: ['agente', 'version', 'estado', 'autor', 'huella'],
  // Propuestas del optimizador (7.4): quién las aprobó o rechazó lo dice `actorId`. Ni el diff
  // ni la justificación (largos; quedan en la propuesta, que no se borra).
  ImprovementProposal: ['agente', 'estado', 'promptVersionId', 'basePromptVersionId'],
  // Memoria de casos (7.5): ni la consulta ni la respuesta (quedan en el caso, sin datos
  // personales; se borran si el cliente pide la supresión).
  SuccessCase: ['agente', 'estado', 'conversationId', 'modelo'],
  // Presupuesto de la IA (4.5). `alertasPct`, separados por comas (lo arma el servicio).
  // `economico`: el modelo de `DEGRADAR` como `PROVEEDOR:modelo`, o nulo (5.5).
  BudgetConfig: ['topeMensualUsd', 'alertasPct', 'accionAlTope', 'economico'],
  // Ajustes de comercial (B4, hasta la 0.25). `copia`: el correo que recibía copia de las cotizaciones,
  // enmascarado como lo muestra la web (`enmascararCorreo`, lo arma el servicio): deja ver el
  // dominio al que se desvían las cotizaciones sin guardar el correo completo.
  SalesConfig: ['copia'],
  // Configuración (etapa 7, ADR-042): los valores de cada grupo y el texto de los correos. Los
  // correos y teléfonos de la empresa llegan enmascarados (AjustesService.paraAuditoria).
  // Textos legales (ADR-051): el texto completo queda en su tabla, que tampoco se borra.
  TextoLegal: ['tipo', 'version'],
  Ajuste: [
    'razonSocial',
    'sitioWeb',
    'direccionBodega',
    'correoComercial',
    // Los teléfonos sueltos son de hasta la 0.26: quedan para leer las entradas viejas.
    'telefonoComercial',
    'otroTelefonoComercial',
    // Los asesores: la inicial y los últimos 4 dígitos de cada uno (lo arma AjustesService).
    'asesores',
    'correoRespuestas',
    'textoWhatsapp',
    'textoSobreStock',
    'textoAgotado',
    'textoProximamente',
    'notaConfirmacion',
    'maxUnidadesLinea',
    'minutosSinUso',
    'largoMensaje',
    'largoComentario',
    'horasMaximas',
    'minutosReautenticacion',
    'minutosCodigoApp',
    'intentosBloqueo',
    'minutosPrimerBloqueo',
    'evaluador',
    'comentariosOptimizador',
    'memoriaDesdeConversacion',
    'diasVigenciaMedicion',
    'megasArchivo',
    'subidasPorHora',
    'abiertasPorAdmin',
    'horasVistaPrevia',
    'asunto',
    'asunto2',
    'asunto3',
    'cuerpo',
    // Los destinatarios de un correo (ADR-050): cada lista enmascarada y separada por comas.
    'para',
    'copia',
    'copiaOculta',
  ],
  // Precios de los modelos (5.5): solo se agregan filas, cada una con su fecha de vigencia.
  ModelPricing: [
    'proveedor',
    'modelo',
    'usdPorMTokIn',
    'usdPorMTokOut',
    'usdPorMTokCacheLectura',
    'usdPorMTokCacheEscritura',
    'vigenteDesde',
  ],
  // Conversaciones (4.6): solo se audita que un admin abrió una (`conversacion.consultada`),
  // sin ningún campo: el texto lo escribe el cliente y puede traer datos personales.
  // `conversacion.anonimizada`: al suprimir al cliente se borró su texto (sin campos).
  Conversation: [],
  // Cotizaciones (4.6): leerlas queda sin campos (llevan correos). La venta (etapa 6 del
  // rediseño, `cotizacion.venta_cambiada`): el estado y el motivo; de la nota, que la escribe el
  // admin y podría traer datos personales, solo que cambió, nunca su texto.
  Quote: ['estado', 'motivo', 'nota'],
  // Retroalimentación (4.6): solo que un admin la leyó, sin campos (la escribe el cliente).
  Feedback: [],
  // Tablero del Inicio (etapa 9, ADR-044): leer las listas con nombres
  // (`tablero.clientes_consultados`) y descargar el Excel (`tablero.descargado`). Solo el
  // periodo y los filtros (`dias` es el de «No vuelven»): ni nombres ni cifras.
  Tablero: ['desde', 'hasta', 'lista', 'tipo', 'dias'],
  // Gasto real de la IA (ADR-047): solo los últimos 4 de la credencial y la tabla de Google
  // (no es secreta). La credencial va cifrada y nunca llega aquí.
  CredencialCosto: ['ultimos4', 'tabla'],
  // Precio sugerido descartado (ADR-048): el modelo y los valores que no se quisieron, y la
  // huella del descarte anterior. Son precios públicos.
  PrecioDescartado: [
    'proveedor',
    'modelo',
    'huella',
    'usdPorMTokIn',
    'usdPorMTokOut',
    'usdPorMTokCacheLectura',
    'usdPorMTokCacheEscritura',
  ],
} as const satisfies Record<string, readonly string[]>;

export type EntidadAuditable = keyof typeof CAMPOS_AUDITABLES;

export type ValorAuditable = string | number | boolean | null;
export type FotoAuditable = Record<string, ValorAuditable>;

/** Un texto más largo se recorta: la auditoría dice qué cambió, no guarda documentos. */
export const MAX_TEXTO_AUDITADO = 500;

/**
 * Convierte un valor de Prisma en uno que se puede guardar y comparar: las fechas en ISO y
 * los `Decimal` (precios) y `bigint` en texto, sin perder precisión. Un objeto o una lista
 * es un error de programación: se falla en vez de guardar algo que nadie revisó.
 */
export function valorAuditable(valor: unknown): ValorAuditable {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === 'boolean') return valor;
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : String(valor);
  if (typeof valor === 'bigint') return valor.toString();
  if (typeof valor === 'string') {
    return valor.length > MAX_TEXTO_AUDITADO ? `${valor.slice(0, MAX_TEXTO_AUDITADO)}…` : valor;
  }
  if (valor instanceof Date) return valor.toISOString();
  if (esDecimal(valor)) return valor.toFixed();
  throw new TypeError('Valor no auditable: solo textos, números, booleanos, fechas o decimales');
}

/** Duck typing de `Prisma.Decimal` (decimal.js), sin depender del cliente generado. */
function esDecimal(valor: unknown): valor is { toFixed(): string } {
  return (
    typeof valor === 'object' &&
    valor !== null &&
    typeof (valor as { toFixed?: unknown }).toFixed === 'function' &&
    typeof (valor as { isFinite?: unknown }).isFinite === 'function'
  );
}

/** El valor completo, para comparar: el recorte de los textos se hace solo al guardar. */
function valorComparable(valor: unknown): ValorAuditable {
  return typeof valor === 'string' ? valor : valorAuditable(valor);
}

function recortado(valor: ValorAuditable): ValorAuditable {
  return typeof valor === 'string' ? valorAuditable(valor) : valor;
}

function foto(entidad: EntidadAuditable, fila: Readonly<Record<string, unknown>>): FotoAuditable {
  const resultado: FotoAuditable = {};
  for (const campo of CAMPOS_AUDITABLES[entidad]) {
    if (Object.hasOwn(fila, campo)) resultado[campo] = valorComparable(fila[campo]);
  }
  return resultado;
}

function recortarFoto(foto: FotoAuditable | null): FotoAuditable | null {
  if (!foto) return null;
  return Object.fromEntries(Object.entries(foto).map(([campo, v]) => [campo, recortado(v)]));
}

/**
 * El antes y el después de un cambio, con solo los campos permitidos:
 * - al crear (`antes` nulo) y al borrar (`despues` nulo) va la foto completa permitida;
 * - al editar van solo los campos permitidos de `despues` cuyo valor cambió (vacío si no
 *   cambió ninguno). `despues` puede traer solo lo que se editó; un campo que solo está en
 *   `antes` no se tocó.
 */
export function cambiosAuditables(
  entidad: EntidadAuditable,
  antes: Readonly<Record<string, unknown>> | null,
  despues: Readonly<Record<string, unknown>> | null,
): { antes: FotoAuditable | null; despues: FotoAuditable | null } {
  const fotoAntes = antes ? foto(entidad, antes) : null;
  const fotoDespues = despues ? foto(entidad, despues) : null;
  if (!fotoAntes || !fotoDespues) {
    return { antes: recortarFoto(fotoAntes), despues: recortarFoto(fotoDespues) };
  }

  const soloAntes: FotoAuditable = {};
  const soloDespues: FotoAuditable = {};
  for (const [campo, nuevo] of Object.entries(fotoDespues)) {
    const previo = Object.hasOwn(fotoAntes, campo) ? (fotoAntes[campo] ?? null) : null;
    if (previo !== nuevo) {
      soloAntes[campo] = recortado(previo);
      soloDespues[campo] = recortado(nuevo);
    }
  }
  return { antes: soloAntes, despues: soloDespues };
}
