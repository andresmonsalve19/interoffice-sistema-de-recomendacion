/**
 * Tipos y formatos de la configuración de IA (tarea 4.4), copiados de la API
 * (`apps/api/src/ia`): el admin no depende de sus paquetes. Ninguna respuesta trae una clave.
 */

export const PROVEEDORES = ['OPENAI', 'ANTHROPIC', 'GOOGLE'] as const;
export type Proveedor = (typeof PROVEEDORES)[number];

export const NOMBRE_PROVEEDOR: Record<Proveedor, string> = {
  OPENAI: 'OpenAI',
  ANTHROPIC: 'Anthropic',
  GOOGLE: 'Google',
};

/** Los agentes, en el orden de docs/04 §2. */
export const AGENTES = [
  'ASESOR',
  'REPUESTOS',
  'COTIZADOR',
  'GUARDIAN',
  'EVALUADOR',
  'OPTIMIZADOR',
] as const;
export type Agente = (typeof AGENTES)[number];

/** Nombre y responsabilidad de cada agente, de docs/04 §2. */
export const AGENTE: Record<Agente, { nombre: string; tarea: string; apodo?: string }> = {
  ASESOR: {
    nombre: 'Asesor',
    /** Como lo llama el cliente (B86): «Asesor (Offi)» en la tabla y «Offi para el cliente». */
    apodo: 'Offi',
    tarea: 'Orquestador: entrevista al cliente, recomienda y delega en los demás.',
  },
  REPUESTOS: {
    nombre: 'Experto en repuestos',
    tarea: 'Reparaciones y partes: la pieza dañada, compatibilidades y tapizados.',
  },
  COTIZADOR: {
    nombre: 'Cotizador',
    tarea: 'Convierte la selección en ítems, paquetes y cantidades del carrito.',
  },
  GUARDIAN: {
    nombre: 'Guardián de políticas',
    tarea: 'Cita literalmente condiciones, garantía y advertencias, y revisa las respuestas.',
  },
  EVALUADOR: {
    nombre: 'Evaluador',
    tarea: 'Califica cada conversación terminada con una rúbrica.',
  },
  OPTIMIZADOR: {
    nombre: 'Optimizador',
    tarea: 'Propone cambios de prompt con evidencia de las evaluaciones.',
  },
};

export type EstadoPrompt = 'BORRADOR' | 'PROPUESTA' | 'ACTIVA' | 'ARCHIVADA' | 'DESCARTADA';
export const NOMBRE_ESTADO: Record<EstadoPrompt, string> = {
  BORRADOR: 'Borrador',
  PROPUESTA: 'Propuesta',
  ACTIVA: 'Activa',
  ARCHIVADA: 'Archivada',
  DESCARTADA: 'Descartada',
};
export const NOMBRE_AUTOR: Record<'HUMANO' | 'OPTIMIZADOR', string> = {
  HUMANO: 'Admin',
  OPTIMIZADOR: 'Optimizador',
};

export interface ClaveIA {
  id: string;
  proveedor: Proveedor;
  /** Lo único que se muestra de la clave. */
  last4: string;
  activo: boolean;
  createdAt: string;
  creadaPor: string;
  /** Cifrada con otra versión de la llave maestra: hay que volver a guardarla para usarla. */
  requiereVolverAGuardar: boolean;
}

export interface ListadoClaves {
  activas: ClaveIA[];
  anteriores: (ClaveIA & { quitadaEn: string })[];
}

export interface ConfigAgente {
  id: string;
  agente: Agente;
  proveedor: Proveedor;
  modelo: string;
  temperatura: number;
  maxTokens: number;
  /** Modelo que se usa si el principal falla (tarea 5.1): los dos o ninguno. */
  proveedorRespaldo: Proveedor | null;
  modeloRespaldo: string | null;
  promptVersionId: string | null;
  updatedAt: string;
}

export interface FilaAgente {
  agente: Agente;
  config: Omit<ConfigAgente, 'agente'> | null;
  promptActivo: { id: string; version: number; createdAt: string } | null;
  proveedorConClave: boolean;
}

export interface VersionPrompt {
  id: string;
  agente: Agente;
  version: number;
  estado: EstadoPrompt;
  autor: 'HUMANO' | 'OPTIMIZADOR';
  createdAt: string;
  /** Cuándo dejó de ser la activa; nula si nunca lo fue o si se archivó antes de guardarlo. */
  archivadaAt: string | null;
}

export interface DetallePrompt extends VersionPrompt {
  contenido: string;
}

/**
 * Las versiones de un agente, la más nueva primero, y aparte la activa y la anterior (pueden no
 * estar en `filas`). La anterior es la archivada más reciente: a la que vuelve «Volver atrás».
 */
export interface ListadoPrompts {
  filas: VersionPrompt[];
  activa: VersionPrompt | null;
  anterior: VersionPrompt | null;
}

/** Como `CLAVE_API` de la API: ASCII visible, sin espacios, de 20 a 300 caracteres. */
const CLAVE_API = /^[\x21-\x7E]{20,300}$/;
/** Como `MODELO_SIN_RUTA` y `MODELO_GOOGLE` de la API: el nombre no cambia la ruta de la URL. */
const MODELO_SIN_RUTA = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,99}$/;
const MODELO_GOOGLE = /^(?:models\/|tunedModels\/)?[A-Za-z0-9][A-Za-z0-9._-]{0,89}$/;
export const MAX_TOKENS = 128_000;
export const MAX_PROMPT = 30_000;
/** Como `MAX_PROMPT_BYTES` de la API. */
const MAX_PROMPT_BYTES = 60_000;
/** El cuerpo de la solicitud no pasa de 64 KiB (`TOPE_CUERPO` de la API); 1 KiB de margen. */
const MAX_CUERPO_BYTES = 63 * 1024;
/** Como `CLAVE_EN_TEXTO` de la API: formas de las claves de API de los proveedores. */
const CLAVE_EN_TEXTO = /(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{30,})/;

export function esModeloValido(proveedor: Proveedor, modelo: string): boolean {
  if (modelo.includes('..')) return false;
  return (proveedor === 'GOOGLE' ? MODELO_GOOGLE : MODELO_SIN_RUTA).test(modelo);
}

/** Temperatura de 0 a 2 con hasta dos decimales, con coma o punto: «0,3», «1.25». */
const TEMPERATURA = /^\d(?:[.,]\d{1,2})?$/;
/** Entero sin separador o con puntos de miles bien puestos: «800», «4.096». «1.5» no sirve. */
const ENTERO = /^(?:\d+|\d{1,3}(?:\.\d{3})+)$/;

function bytes(texto: string): number {
  return new TextEncoder().encode(texto).length;
}

export function esAgente(valor: string): valor is Agente {
  return (AGENTES as readonly string[]).includes(valor);
}

export function esProveedor(valor: string): valor is Proveedor {
  return (PROVEEDORES as readonly string[]).includes(valor);
}

/**
 * El error de una clave pegada, o `null` si sirve. Los espacios de los extremos (copiar y pegar
 * suele traerlos) se quitan antes de enviarla: ver `limpiarClave`.
 */
export function errorDeClave(clave: string): string | null {
  const limpia = limpiarClave(clave);
  if (!limpia) return 'Pegue la clave que le dio el proveedor.';
  if (/\s/.test(limpia)) return 'La clave no lleva espacios. Cópiela de nuevo.';
  if (!CLAVE_API.test(limpia)) {
    return 'La clave debe tener de 20 a 300 caracteres, sin tildes ni espacios. Cópiela de nuevo.';
  }
  return null;
}

export function limpiarClave(clave: string): string {
  return clave.trim();
}

export interface ValoresAgente {
  proveedor: string;
  modelo: string;
  temperatura: string;
  maxTokens: string;
  /** Vacío: sin respaldo. */
  proveedorRespaldo: string;
  modeloRespaldo: string;
}

export interface DatosAgente {
  proveedor: Proveedor;
  modelo: string;
  temperatura: number;
  maxTokens: number;
  respaldo: { proveedor: Proveedor; modelo: string } | null;
}

/**
 * Temperatura y tope de tokens que el formulario propone a un agente sin modelo guardado
 * (context/12 B79). Son un punto de partida: se pueden cambiar antes de guardar. Temperatura
 * baja para respuestas previsibles; el evaluador en 0 para que califique igual cada vez.
 */
export const SUGERIDO_AGENTE: Record<Agente, { temperatura: number; maxTokens: number }> = {
  ASESOR: { temperatura: 0.3, maxTokens: 4000 },
  REPUESTOS: { temperatura: 0.3, maxTokens: 3000 },
  COTIZADOR: { temperatura: 0.3, maxTokens: 3000 },
  GUARDIAN: { temperatura: 0.3, maxTokens: 1500 },
  EVALUADOR: { temperatura: 0, maxTokens: 3000 },
  OPTIMIZADOR: { temperatura: 0.3, maxTokens: 4000 },
};

/** La lista de modelos de un proveedor (`GET /admin-api/ia/modelos`). */
export type ListaModelos =
  | { estado: 'ok'; modelos: string[] }
  | { estado: 'sin_clave' | 'clave_rechazada' | 'no_disponible'; modelos: [] };

/** Un modelo de la lista pública de precios (ADR-048), con su precio de referencia por millón. */
export interface ReferenciaModelo {
  modelo: string;
  tipo: 'CHAT' | 'EMBEDDINGS';
  usdPorMTokIn: string;
  usdPorMTokOut: string;
  usdPorMTokCacheLectura: string | null;
  usdPorMTokCacheEscritura: string | null;
  leidoAt: string;
}

/** `GET /admin-api/ia/precios/referencia`. */
export interface ListaReferencia {
  modelos: ReferenciaModelo[];
}

/** Una opción del campo del modelo y de dónde salió. */
export interface OpcionModelo {
  modelo: string;
  /** La lista de su clave, la de precios de referencia o las dos. */
  origen: 'clave' | 'referencia' | 'ambas';
}

/**
 * Qué muestra el campo del modelo: en espera mientras no hay proveedor o se cargan las listas
 * (no hay dónde escribir algo que se pierda al llegar), o el campo con sus opciones y un aviso
 * de por qué faltan algunas. Sin opciones, el campo sirve igual para escribir el nombre.
 */
export type VistaCampoModelo =
  | { tipo: 'espera'; texto: string }
  | { tipo: 'lista'; opciones: OpcionModelo[]; aviso: string | null };

export function vistaCampoModelo(entrada: {
  proveedor: string;
  datos: ListaModelos | null;
  falloCarga: boolean;
  /** `undefined`: el formulario no usa la lista de referencia (el de cada agente). */
  referencia?: { datos: ListaReferencia | null; fallo: boolean } | undefined;
}): VistaCampoModelo {
  const { proveedor, datos, referencia } = entrada;
  if (!esProveedor(proveedor)) return { tipo: 'espera', texto: 'Elija primero el proveedor' };
  const nombre = NOMBRE_PROVEEDOR[proveedor];
  if (
    (datos === null && !entrada.falloCarga) ||
    (referencia && referencia.datos === null && !referencia.fallo)
  ) {
    return { tipo: 'espera', texto: 'Cargando los modelos…' };
  }
  const deClave = datos?.estado === 'ok' ? datos.modelos : [];
  const deReferencia = referencia?.datos?.modelos.map((m) => m.modelo) ?? [];
  const opciones = new Map<string, OpcionModelo>();
  for (const modelo of deClave) opciones.set(modelo, { modelo, origen: 'clave' });
  for (const modelo of deReferencia) {
    opciones.set(modelo, { modelo, origen: opciones.has(modelo) ? 'ambas' : 'referencia' });
  }
  const lista = [...opciones.values()].sort((a, b) => a.modelo.localeCompare(b.modelo));

  let aviso: string | null = null;
  if (datos?.estado === 'sin_clave') {
    aviso = referencia
      ? `Sin la clave de ${nombre} guardada, la lista no sabe cuáles puede usar su cuenta.`
      : `Guarde la clave de ${nombre} para ver la lista de sus modelos.`;
  } else if (datos?.estado === 'clave_rechazada') {
    aviso = `${nombre} rechazó la clave guardada: revísela en Inteligencia artificial.`;
  } else if (datos === null || datos.estado !== 'ok' || datos.modelos.length === 0) {
    aviso = `No se pudo leer la lista de modelos de ${nombre}.`;
  }
  if (lista.length === 0 && aviso) aviso = `${aviso} Escriba el nombre.`;
  return { tipo: 'lista', opciones: lista, aviso };
}

/** Las opciones que se muestran al escribir: las que contienen el texto, sin importar mayúsculas. */
export function filtrarModelos(opciones: OpcionModelo[], texto: string, max = 200): OpcionModelo[] {
  const buscado = texto.trim().toLowerCase();
  const halladas = buscado
    ? opciones.filter((o) => o.modelo.toLowerCase().includes(buscado))
    : opciones;
  return halladas.slice(0, max);
}

/** La ayuda del campo del nombre de un modelo, igual en todos los formularios. */
export const AYUDA_MODELO =
  'El nombre exacto que da el proveedor en su documentación. En Google puede empezar con models/.';

/** El error del nombre de un modelo para el proveedor elegido, o `null`. */
export function errorDeModelo(proveedor: string, modelo: string): string | null {
  if (!modelo) return 'Escriba el nombre del modelo.';
  // Sin proveedor elegido, la regla más estricta (sin barras).
  if (esModeloValido(esProveedor(proveedor) ? proveedor : 'OPENAI', modelo)) return null;
  return proveedor === 'GOOGLE'
    ? 'Escriba el nombre como lo da Google, sin espacios; puede empezar con models/.'
    : 'Escriba el nombre como lo da el proveedor, sin espacios ni barras.';
}

/** Valida el formulario de un agente: los datos para la API o los errores por campo. */
export function validarAgente(
  valores: ValoresAgente,
): { datos: DatosAgente; errores: null } | { datos: null; errores: Record<string, string> } {
  const errores: Record<string, string> = {};
  const modelo = valores.modelo.trim();
  const textoTemp = valores.temperatura.trim();
  const textoTokens = valores.maxTokens.trim();
  const modeloRespaldo = valores.modeloRespaldo.trim();
  const temperatura = Number(textoTemp.replace(',', '.'));
  const maxTokens = Number(textoTokens.replaceAll('.', ''));

  if (!esProveedor(valores.proveedor)) errores['proveedor'] = 'Elija el proveedor.';
  const errorModelo = errorDeModelo(valores.proveedor, modelo);
  if (errorModelo) errores['modelo'] = errorModelo;
  if (!TEMPERATURA.test(textoTemp)) {
    errores['temperatura'] = 'Escriba un número de 0 a 2 con hasta 2 decimales, por ejemplo 0,3.';
  } else if (temperatura > 2) {
    errores['temperatura'] = 'La temperatura va de 0 a 2.';
  }
  if (!ENTERO.test(textoTokens)) {
    errores['maxTokens'] = 'Escriba un número entero, sin decimales, por ejemplo 800.';
  } else if (maxTokens < 1 || maxTokens > MAX_TOKENS) {
    errores['maxTokens'] = `El tope va de 1 a ${MAX_TOKENS.toLocaleString('es-CO')} tokens.`;
  }
  if (valores.proveedorRespaldo === '') {
    if (modeloRespaldo) {
      errores['proveedorRespaldo'] = 'Elija el proveedor del respaldo, o borre su modelo.';
    }
  } else if (!esProveedor(valores.proveedorRespaldo)) {
    errores['proveedorRespaldo'] = 'Elija el proveedor del respaldo.';
  } else {
    const errorRespaldo = errorDeModelo(valores.proveedorRespaldo, modeloRespaldo);
    if (errorRespaldo) errores['modeloRespaldo'] = errorRespaldo;
    else if (valores.proveedorRespaldo === valores.proveedor && modeloRespaldo === modelo) {
      errores['modeloRespaldo'] = 'El respaldo debe ser otro modelo.';
    }
  }

  if (Object.keys(errores).length > 0) return { datos: null, errores };
  return {
    datos: {
      proveedor: valores.proveedor as Proveedor,
      modelo,
      temperatura,
      maxTokens,
      respaldo:
        valores.proveedorRespaldo === ''
          ? null
          : { proveedor: valores.proveedorRespaldo as Proveedor, modelo: modeloRespaldo },
    },
    errores: null,
  };
}

/** El error del texto de un prompt, o `null`. Los mismos límites que la API, antes de enviarlo. */
export function errorDePrompt(contenido: string): string | null {
  const texto = contenido.trim();
  if (!texto) return 'Escriba el texto del prompt.';
  if (texto.length > MAX_PROMPT) {
    return `El prompt pasa de ${MAX_PROMPT.toLocaleString('es-CO')} caracteres: tiene ${texto.length.toLocaleString('es-CO')}.`;
  }
  // Las tildes, los símbolos y los emojis ocupan más de un byte; los saltos de línea y las
  // comillas, dos en el cuerpo de la solicitud.
  if (
    bytes(texto) > MAX_PROMPT_BYTES ||
    bytes(JSON.stringify({ contenido: texto })) > MAX_CUERPO_BYTES
  ) {
    return 'El texto es demasiado largo: recórtelo (tiene muchos símbolos, emojis o saltos de línea).';
  }
  if (CLAVE_EN_TEXTO.test(texto)) {
    return 'El texto parece incluir una clave de API. Quítela: la IA podría repetirla.';
  }
  return null;
}

/**
 * Huella SHA-256 (hex) del texto de una versión, como `huellaPrompt` de la API. Activar la manda:
 * si el borrador cambió desde que se leyó, la API no lo activa.
 */
export async function huellaDe(contenido: string): Promise<string> {
  const resumen = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(contenido));
  return Array.from(new Uint8Array(resumen), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Un número como se escribe en Colombia: «4.096». */
export function textoEntero(valor: number): string {
  return valor.toLocaleString('es-CO');
}

/** La temperatura como se escribe en Colombia (coma decimal). */
export function textoTemperatura(valor: number): string {
  return valor.toLocaleString('es-CO', { maximumFractionDigits: 2 });
}

/** Un modelo que no respondió en la prueba (sin el mensaje del proveedor). */
export interface IntentoFallido {
  proveedor: Proveedor;
  modelo: string;
  motivo: 'sin_clave' | 'clave_ilegible' | 'modelo_invalido' | 'http' | 'red' | 'tiempo' | 'otro';
  estadoHttp?: number;
  llamadas: number;
}

/** Lo que responde `POST ia/agentes/:agente/probar` (tarea 5.1). */
export type ResultadoPrueba =
  | {
      ok: true;
      respondio: { proveedor: Proveedor; modelo: string; respaldo: boolean };
      tokensEntrada: number;
      tokensSalida: number;
      duracionMs: number;
      /** El modelo que respondió no tiene precio registrado: su gasto queda en 0. */
      sinPrecio: boolean;
    }
  | {
      ok: false;
      codigo:
        'SIN_CONFIGURACION' | 'SIN_PROMPT' | 'SIN_CLAVE' | 'PROVEEDOR' | 'TIEMPO' | 'CANCELADA';
      mensaje: string;
      intentos: IntentoFallido[];
      duracionMs: number;
    };

function porQueFallo(intento: IntentoFallido): string {
  const http = intento.estadoHttp ? ` (HTTP ${intento.estadoHttp})` : '';
  switch (intento.motivo) {
    case 'sin_clave':
      return 'no hay una clave guardada para este proveedor';
    case 'clave_ilegible':
      return 'la clave guardada no se puede leer: regístrela de nuevo';
    case 'modelo_invalido':
      return 'el nombre del modelo no es válido: corríjalo y guarde';
    case 'tiempo':
      return 'el proveedor no contestó a tiempo';
    case 'red':
      return 'no hubo conexión con el proveedor';
    case 'otro':
      return 'falló por una causa desconocida';
    case 'http': {
      const estado = intento.estadoHttp ?? 0;
      if (estado === 401 || estado === 403) return `el proveedor rechazó la clave${http}`;
      if (estado === 404) return `el proveedor no reconoce el nombre del modelo${http}`;
      if (estado === 429) return `el proveedor pidió esperar: límite de uso o sin saldo${http}`;
      if (estado >= 500) return `el proveedor tuvo una falla${http}`;
      return `el proveedor rechazó la solicitud${http}`;
    }
  }
}

function segundos(ms: number): string {
  return `${(ms / 1000).toLocaleString('es-CO', { maximumFractionDigits: 1 })} s`;
}

/**
 * Texto del resultado de la prueba de un agente, para el panel. Con `economico`, la prueba fue
 * del modelo económico del presupuesto (5.5), sin respaldo.
 */
export function describirPrueba(
  resultado: ResultadoPrueba,
  { economico = false }: { economico?: boolean } = {},
): {
  tono: 'exito' | 'advertencia' | 'error';
  titulo: string;
  lineas: string[];
} {
  const quienResponde = economico ? 'El modelo económico' : 'El agente';
  if (resultado.ok) {
    const { proveedor, modelo, respaldo } = resultado.respondio;
    const quien = `${NOMBRE_PROVEEDOR[proveedor]} · ${modelo}`;
    const lineas = [`Respondió ${quien} en ${segundos(resultado.duracionMs)}.`];
    if (resultado.sinPrecio) {
      lineas.push(
        'Este modelo no tiene precio registrado: su gasto queda en 0 y el presupuesto no lo cuenta.',
      );
    }
    if (respaldo) {
      return {
        tono: 'advertencia',
        titulo: 'El modelo principal falló y respondió el respaldo',
        lineas,
      };
    }
    return resultado.sinPrecio
      ? { tono: 'advertencia', titulo: `${quienResponde} responde, pero sin precio`, lineas }
      : { tono: 'exito', titulo: `${quienResponde} responde`, lineas };
  }
  const lineas = resultado.intentos.map((intento) => {
    const veces = intento.llamadas > 1 ? `, tras ${intento.llamadas} intentos` : '';
    return `${NOMBRE_PROVEEDOR[intento.proveedor]} · ${intento.modelo}: ${porQueFallo(intento)}${veces}.`;
  });
  switch (resultado.codigo) {
    case 'SIN_CONFIGURACION':
      return economico
        ? {
            tono: 'error',
            titulo: 'No hay un modelo económico guardado',
            lineas: ['Elíjalo en el presupuesto, en Gasto de la IA.'],
          }
        : { tono: 'error', titulo: 'Guarde primero el modelo del agente', lineas };
    case 'SIN_PROMPT':
      return { tono: 'error', titulo: 'El agente no tiene un prompt activo', lineas };
    case 'SIN_CLAVE':
      return { tono: 'error', titulo: 'Falta la clave del proveedor', lineas };
    case 'TIEMPO':
      return { tono: 'error', titulo: 'Ningún modelo contestó a tiempo', lineas };
    case 'CANCELADA':
      return { tono: 'error', titulo: 'La prueba se canceló', lineas };
    case 'PROVEEDOR':
      return {
        tono: 'error',
        titulo: economico ? 'El modelo económico no respondió' : 'Ningún modelo respondió',
        lineas,
      };
  }
}

/**
 * El resultado de la prueba como lo muestra el diseño (PanelAgente `.resp`): «Respondió
 * gpt-5.4-mini» en negrita y, debajo, «1,2 s · 18 tokens de entrada · 6 de salida». Las notas
 * explican un respaldo, un modelo sin precio o por qué falló cada intento.
 */
export function vistaPrueba(
  resultado: ResultadoPrueba,
  { economico = false }: { economico?: boolean } = {},
): {
  tono: 'exito' | 'advertencia' | 'error';
  titulo: string;
  detalle: string | null;
  notas: string[];
} {
  if (!resultado.ok) {
    const { titulo, lineas } = describirPrueba(resultado, { economico });
    return { tono: 'error', titulo, detalle: null, notas: lineas };
  }
  const { modelo, respaldo } = resultado.respondio;
  const notas: string[] = [];
  if (respaldo) notas.push('El modelo principal falló: respondió el respaldo.');
  if (resultado.sinPrecio) {
    notas.push(
      'Este modelo no tiene precio registrado: su gasto queda en 0 y el presupuesto no lo cuenta.',
    );
  }
  return {
    tono: notas.length > 0 ? 'advertencia' : 'exito',
    titulo: `Respondió ${modelo}${economico ? ' (modelo económico)' : ''}`,
    detalle: `${segundos(resultado.duracionMs)} · ${resultado.tokensEntrada.toLocaleString(
      'es-CO',
    )} tokens de entrada · ${resultado.tokensSalida.toLocaleString('es-CO')} de salida`,
    notas,
  };
}

// --- Propuestas del optimizador (tarea 7.4, ADR-028) ---

export const ESTADOS_PROPUESTA = ['PENDIENTE', 'APROBADA', 'RECHAZADA'] as const;
export type EstadoPropuesta = (typeof ESTADOS_PROPUESTA)[number];
export const NOMBRE_ESTADO_PROPUESTA: Record<EstadoPropuesta, string> = {
  PENDIENTE: 'Pendiente',
  APROBADA: 'Aprobada',
  RECHAZADA: 'Rechazada',
};
/** Diseño PanelPropuestas: pendiente en ámbar, aprobada en verde y rechazada en lila. */
export const TONO_ESTADO_PROPUESTA: Record<EstadoPropuesta, 'alerta' | 'bien' | 'neutro'> = {
  PENDIENTE: 'alerta',
  APROBADA: 'bien',
  RECHAZADA: 'neutro',
};

export type TipoPropuesta = 'PROMPT' | 'REGLA' | 'FAQ' | 'EJEMPLO';
export const NOMBRE_TIPO_PROPUESTA: Record<TipoPropuesta, string> = {
  PROMPT: 'Cambio del prompt',
  REGLA: 'Regla nueva',
  FAQ: 'Pregunta frecuente',
  EJEMPLO: 'Ejemplo',
};

export interface FilaPropuesta {
  id: string;
  tipo: TipoPropuesta;
  agente: Agente | null;
  estado: EstadoPropuesta;
  createdAt: string;
  revisadoAt: string | null;
  /** Cuánto subió el puntaje del set dorado con el candidato; `null` si no se guardó. */
  deltaPuntaje: number | null;
  version: number | null;
  versionBase: number | null;
}

export interface ListadoPropuestas {
  filas: FilaPropuesta[];
  total: number;
  /** Las pendientes de todas las páginas, para el aviso. */
  pendientes: number;
  porPagina: number;
}

/** Si la propuesta se puede aprobar hoy (la API lo revisa de nuevo al aprobar). */
export type VigenciaPropuesta =
  | { vigente: true }
  | { vigente: false; codigo: 'base_cambio' | 'medicion_vencida'; mensaje: string };

export interface MetricasCorrida {
  puntaje: number;
  entera: boolean;
  criticas: number;
  errores: number;
  tokens: number;
  fecha: string;
}

/** Las métricas que guardó el optimizador al medir el candidato contra el prompt activo. */
export interface MetricasPropuesta {
  base: MetricasCorrida;
  candidato: MetricasCorrida;
  deltaPuntaje: number;
  mejoraron: string[];
  empeoraron: string[];
  criticasNuevas: string[];
}

export interface GrupoPropuesta {
  patron: string;
  agente: string;
  criterios: string[];
  casos: number;
}

export interface FuentesPropuesta {
  ventanaDias: number;
  calificadas: number;
  negativos: number;
  positivos: number;
  comentarios: number;
}

export interface DetallePropuesta {
  id: string;
  tipo: TipoPropuesta;
  agente: Agente | null;
  estado: EstadoPropuesta;
  diff: string;
  /** Índices (de 0, en `diff.split('\n')`) de las líneas agregadas que tocan las políticas. */
  lineasPoliticas: number[];
  justificacion: string;
  diagnostico: string | null;
  grupos: GrupoPropuesta[];
  metricas: MetricasPropuesta | null;
  fuentes: FuentesPropuesta | null;
  createdAt: string;
  revisadoAt: string | null;
  revisadoPor: string | null;
  candidato: {
    id: string;
    version: number;
    estado: EstadoPrompt;
    contenido: string;
    huella: string;
  } | null;
  base: { id: string; version: number; estado: EstadoPrompt } | null;
  /** Solo de una pendiente; `null` en las demás. */
  vigencia: VigenciaPropuesta | null;
  /** Desde cuándo la medición ya no sirve para aprobar. */
  venceAt: string;
}

export type TipoLineaDiff = 'encabezado' | 'agregada' | 'quitada' | 'contexto';

export interface LineaDiff {
  numero: number;
  texto: string;
  tipo: TipoLineaDiff;
  /** Agregada y toca condiciones, garantía o advertencias: se lee con más cuidado. */
  politica: boolean;
}

/** Las líneas del diff unificado, con su tipo y si la API las marcó por tocar las políticas. */
export function lineasDelDiff(diff: string, lineasPoliticas: readonly number[]): LineaDiff[] {
  if (diff === '') return [];
  const marcadas = new Set(lineasPoliticas);
  return diff.split('\n').map((texto, numero) => {
    const tipo: TipoLineaDiff = texto.startsWith('@@')
      ? 'encabezado'
      : texto.startsWith('+')
        ? 'agregada'
        : texto.startsWith('-')
          ? 'quitada'
          : 'contexto';
    return { numero, texto, tipo, politica: tipo === 'agregada' && marcadas.has(numero) };
  });
}

/** «+6,5 puntos», con signo, para el cambio de puntaje del set dorado. */
export function textoDelta(delta: number | null): string {
  if (delta === null || !Number.isFinite(delta)) return 'Sin dato';
  const signo = delta > 0 ? '+' : delta < 0 ? '−' : '';
  const valor = Math.abs(delta).toLocaleString('es-CO', { maximumFractionDigits: 2 });
  return `${signo}${valor} ${Math.abs(delta) === 1 ? 'punto' : 'puntos'}`;
}

// --- Memoria de casos exitosos (tarea 7.5, ADR-029) ---

export const ESTADOS_CASO = ['ACTIVO', 'RETIRADO'] as const;
export type EstadoCaso = (typeof ESTADOS_CASO)[number];
export const NOMBRE_ESTADO_CASO: Record<EstadoCaso, string> = {
  ACTIVO: 'Activo',
  RETIRADO: 'Retirado',
};
export const TONO_ESTADO_CASO: Record<EstadoCaso, 'bien' | 'apagado'> = {
  ACTIVO: 'bien',
  RETIRADO: 'apagado',
};

/** Los mismos largos que revisa la API (`LIMITES_CASOS`); el panel avisa antes de enviar. */
export const LARGOS_CASO = {
  consulta: { minimo: 10, maximo: 600 },
  respuesta: { minimo: 20, maximo: 1500 },
} as const;

export type CampoCaso = keyof typeof LARGOS_CASO;

/** Crear o retirar un caso cambia la huella de la memoria: las mediciones dejan de valer. */
export const AVISO_PROPUESTAS_CASO =
  'Crear o retirar un caso deja sin validez las propuestas del optimizador que estén ' +
  'pendientes: habrá que medirlas otra vez.';

export interface FilaCaso {
  id: string;
  estado: EstadoCaso;
  consulta: string;
  respuesta: string;
  conversationId: string | null;
  createdAt: string;
  retiradoAt: string | null;
  creadoPor: string | null;
  retiradoPor: string | null;
  /**
   * Cuándo se borra, con su conversación (la vuelta del worker después de los 90 días, ADR-037);
   * `null` si se escribió a mano.
   */
  borraEl: string | null;
  /** Activo y se borra en los próximos `diasAviso` días: cuenta en `porBorrarse`. */
  seBorraPronto: boolean;
}

export interface ListadoCasos {
  filas: FilaCaso[];
  total: number;
  /** Activos en total, sin el filtro: cuentan para el tope. */
  activos: number;
  /** Activos que se borran con su conversación en los próximos `diasAviso` días. */
  porBorrarse: number;
  /** El primero de esos borrados; `null` si no hay ninguno. */
  proximoBorrado: string | null;
  diasAviso: number;
  /** Días que se guarda una conversación (ADR-037). */
  diasRetencion: number;
  maximoActivos: number;
  porPagina: number;
}

export interface BorradorCaso {
  conversacionId: string;
  /** Cuándo se borra el caso, con su conversación (ADR-037). */
  borraEl: string;
  /** Días que se guarda una conversación. */
  diasRetencion: number;
  consulta: string;
  respuesta: string;
  /** Quedaron mensajes por fuera o uno se cortó en el máximo. */
  cortado: boolean;
}

/** Los errores de largo de un caso por campo, como los diría la API. */
export function erroresDeLargo(
  valores: Record<CampoCaso, string>,
): Partial<Record<CampoCaso, string>> {
  const errores: Partial<Record<CampoCaso, string>> = {};
  for (const campo of Object.keys(LARGOS_CASO) as CampoCaso[]) {
    const largo = valores[campo].trim().length;
    const { minimo, maximo } = LARGOS_CASO[campo];
    if (largo < minimo) errores[campo] = `Escriba al menos ${minimo} caracteres.`;
    else if (largo > maximo) {
      errores[campo] =
        `Tiene ${largo.toLocaleString('es-CO')} caracteres; el máximo es ${maximo.toLocaleString('es-CO')}.`;
    }
  }
  return errores;
}

/** Un texto largo cortado para una tabla, sin partir una palabra cuando se puede. */
export function resumenCaso(texto: string, maximo = 160): string {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  if (limpio.length <= maximo) return limpio;
  const corte = limpio.slice(0, maximo);
  const espacio = corte.lastIndexOf(' ');
  return `${(espacio > maximo * 0.6 ? corte.slice(0, espacio) : corte).trimEnd()}…`;
}
