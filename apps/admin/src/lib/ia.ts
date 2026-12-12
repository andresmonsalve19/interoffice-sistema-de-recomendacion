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
export const AGENTE: Record<Agente, { nombre: string; tarea: string }> = {
  ASESOR: {
    nombre: 'Asesor',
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

export type EstadoPrompt = 'BORRADOR' | 'PROPUESTA' | 'ACTIVA' | 'ARCHIVADA';
export const NOMBRE_ESTADO: Record<EstadoPrompt, string> = {
  BORRADOR: 'Borrador',
  PROPUESTA: 'Propuesta',
  ACTIVA: 'Activa',
  ARCHIVADA: 'Archivada',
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
}

export interface DetallePrompt extends VersionPrompt {
  contenido: string;
}

/** Como `CLAVE_API` de la API: ASCII visible, sin espacios, de 20 a 300 caracteres. */
const CLAVE_API = /^[\x21-\x7E]{20,300}$/;
/** Como `NOMBRE_MODELO` de la API. */
const NOMBRE_MODELO = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}$/;
export const MAX_TOKENS = 128_000;
export const MAX_PROMPT = 30_000;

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
}

export interface DatosAgente {
  proveedor: Proveedor;
  modelo: string;
  temperatura: number;
  maxTokens: number;
}

/** Valida el formulario de un agente: los datos para la API o los errores por campo. */
export function validarAgente(
  valores: ValoresAgente,
): { datos: DatosAgente; errores: null } | { datos: null; errores: Record<string, string> } {
  const errores: Record<string, string> = {};
  const modelo = valores.modelo.trim();
  const temperatura = Number(valores.temperatura.trim().replace(',', '.'));
  const maxTokens = Number(valores.maxTokens.trim().replace(/[.\s]/g, ''));

  if (!esProveedor(valores.proveedor)) errores['proveedor'] = 'Elija el proveedor.';
  if (!modelo) errores['modelo'] = 'Escriba el nombre del modelo.';
  else if (!NOMBRE_MODELO.test(modelo)) {
    errores['modelo'] = 'Escriba el nombre como lo da el proveedor, sin espacios.';
  }
  if (!valores.temperatura.trim() || !Number.isFinite(temperatura)) {
    errores['temperatura'] = 'Escriba un número de 0 a 2, por ejemplo 0,3.';
  } else if (temperatura < 0 || temperatura > 2) {
    errores['temperatura'] = 'La temperatura va de 0 a 2.';
  }
  if (!valores.maxTokens.trim() || !Number.isInteger(maxTokens)) {
    errores['maxTokens'] = 'Escriba un número entero, sin decimales.';
  } else if (maxTokens < 1 || maxTokens > MAX_TOKENS) {
    errores['maxTokens'] = `El tope va de 1 a ${MAX_TOKENS.toLocaleString('es-CO')} tokens.`;
  }

  if (Object.keys(errores).length > 0) return { datos: null, errores };
  return {
    datos: {
      proveedor: valores.proveedor as Proveedor,
      modelo,
      temperatura: Math.round(temperatura * 100) / 100,
      maxTokens,
    },
    errores: null,
  };
}

/** El error del texto de un prompt, o `null`. */
export function errorDePrompt(contenido: string): string | null {
  const texto = contenido.trim();
  if (!texto) return 'Escriba el texto del prompt.';
  if (texto.length > MAX_PROMPT) {
    return `El prompt pasa de ${MAX_PROMPT.toLocaleString('es-CO')} caracteres: tiene ${texto.length.toLocaleString('es-CO')}.`;
  }
  return null;
}

/** La temperatura como se escribe en Colombia (coma decimal). */
export function textoTemperatura(valor: number): string {
  return valor.toLocaleString('es-CO', { maximumFractionDigits: 2 });
}
