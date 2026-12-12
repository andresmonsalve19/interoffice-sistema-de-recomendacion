import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogle } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModelV4 } from '@ai-sdk/provider';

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

/** Crea el modelo de lenguaje de un proveedor con la clave dada. */
export type FabricaDeModelos = (
  proveedor: ProveedorIA,
  modelo: string,
  clave: string,
) => LanguageModelV4;

/**
 * La fábrica real: un cliente por llamada, con la clave en memoria y la URL fija. Nunca toma la
 * clave ni la URL del entorno.
 */
export const crearModeloDeProveedor: FabricaDeModelos = (proveedor, modelo, clave) => {
  const opciones = { apiKey: clave, baseURL: URL_PROVEEDOR[proveedor] };
  switch (proveedor) {
    case 'OPENAI':
      return createOpenAI(opciones)(modelo);
    case 'ANTHROPIC':
      return createAnthropic(opciones)(modelo);
    case 'GOOGLE':
      return createGoogle(opciones)(modelo);
  }
};
