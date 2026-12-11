/**
 * Proveedores de IA soportados (agnóstico): el admin elige proveedor y modelo
 * por agente y registra su clave cifrada. Ver docs/04-agentes-ia.md.
 */
export const PROVEEDORES_IA = ['openai', 'anthropic', 'google'] as const;

export type ProveedorIA = (typeof PROVEEDORES_IA)[number];

export function esProveedorIA(valor: unknown): valor is ProveedorIA {
  return typeof valor === 'string' && (PROVEEDORES_IA as readonly string[]).includes(valor);
}
