import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogle } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModelV4 } from '@ai-sdk/provider';
import { wrapLanguageModel } from 'ai';
import { middlewareOpenAI } from './middleware-openai.js';

/**
 * Proveedores de IA soportados (agnóstico): el admin elige proveedor y modelo por agente y
 * registra su clave cifrada. Los nombres son los del enum `ProveedorIA` de la BD. Ver
 * docs/04-agentes-ia.md y ADR-013.
 */
export const PROVEEDORES_IA = ['OPENAI', 'ANTHROPIC', 'GOOGLE'] as const;

export type ProveedorIA = (typeof PROVEEDORES_IA)[number];

export function esProveedorIA(valor: unknown): valor is ProveedorIA {
  return typeof valor === 'string' && (PROVEEDORES_IA as readonly string[]).includes(valor);
}

/** Los agentes del producto (docs/04 §2), con los nombres del enum `AgenteIA` de la BD. */
export const AGENTES_IA = [
  'ASESOR',
  'REPUESTOS',
  'COTIZADOR',
  'GUARDIAN',
  'EVALUADOR',
  'OPTIMIZADOR',
] as const;

export type AgenteIA = (typeof AGENTES_IA)[number];

/**
 * URL de cada proveedor, fija: si no se pasa, el SDK la toma del entorno (`OPENAI_BASE_URL`,
 * `ANTHROPIC_BASE_URL`) y la clave podría terminar en otro host.
 */
export const URL_PROVEEDOR: Readonly<Record<ProveedorIA, string>> = {
  OPENAI: 'https://api.openai.com/v1',
  ANTHROPIC: 'https://api.anthropic.com/v1',
  GOOGLE: 'https://generativelanguage.googleapis.com/v1beta',
};

/**
 * Temperatura máxima que acepta cada proveedor: Anthropic va de 0 a 1; OpenAI y Google, de 0 a 2.
 * El panel guarda de 0 a 2 (ADR-013 §6) y el gateway la recorta.
 */
export const TEMPERATURA_MAXIMA: Readonly<Record<ProveedorIA, number>> = {
  OPENAI: 2,
  ANTHROPIC: 1,
  GOOGLE: 2,
};

/**
 * El nombre del modelo como lo da el proveedor. OpenAI y Anthropic, sin barras (p. ej.
 * `gpt-5-mini`, `ft:gpt-4o-mini:org:x:1`). Google pone el modelo en la ruta de la URL: solo
 * admite el prefijo `models/` o `tunedModels/` y ninguna otra barra, para que el nombre no
 * pueda llevar la clave a otra ruta del proveedor. En ninguno se acepta `..`.
 */
export const MODELO_SIN_RUTA = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,99}$/;
export const MODELO_GOOGLE = /^(?:models\/|tunedModels\/)?[A-Za-z0-9][A-Za-z0-9._-]{0,89}$/;

export function esModeloValido(proveedor: ProveedorIA, modelo: string): boolean {
  if (modelo.includes('..')) return false;
  return (proveedor === 'GOOGLE' ? MODELO_GOOGLE : MODELO_SIN_RUTA).test(modelo);
}

/**
 * `fetch` que no sigue redirecciones (ASVS 15.3.2): el SDK manda la clave en cada solicitud, y una
 * redirección la llevaría a otro host. Con una, la llamada falla como un error de red. Toma el
 * `fetch` global en cada llamada (las pruebas lo reemplazan).
 */
export function sinRedirecciones(base?: typeof globalThis.fetch): typeof globalThis.fetch {
  return (entrada, init) => (base ?? globalThis.fetch)(entrada, { ...init, redirect: 'error' });
}

/** Crea el modelo de lenguaje de un proveedor con la clave dada. */
export type FabricaDeModelos = (
  proveedor: ProveedorIA,
  modelo: string,
  clave: string,
) => LanguageModelV4;

/**
 * La fábrica real: un cliente por llamada, con la clave en memoria y la URL fija. Nunca toma la
 * clave ni la URL del entorno. Vuelve a validar el nombre del modelo aunque la API ya lo haga al
 * guardarlo: una semilla, una migración o una escritura directa en la BD no pasan por la API.
 */
export const crearModeloDeProveedor: FabricaDeModelos = (proveedor, modelo, clave) => {
  if (!esModeloValido(proveedor, modelo)) {
    throw new TypeError('El nombre del modelo no es válido.');
  }
  const opciones = { apiKey: clave, baseURL: URL_PROVEEDOR[proveedor], fetch: sinRedirecciones() };
  switch (proveedor) {
    case 'OPENAI':
      // Sin retención y una sola respuesta por paso (middleware-openai.ts).
      return wrapLanguageModel({
        model: createOpenAI(opciones)(modelo),
        middleware: middlewareOpenAI,
      });
    case 'ANTHROPIC':
      return createAnthropic(opciones)(modelo);
    case 'GOOGLE':
      return createGoogle(opciones)(modelo);
    default:
      throw new TypeError('Proveedor de IA desconocido.');
  }
};
