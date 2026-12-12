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
  PriceListItem: 'Precio',
  Client: 'Cliente',
  ImportJob: 'Importación',
  AIProviderConfig: 'Clave de IA',
  AgentConfig: 'Configuración de agente',
  PromptVersion: 'Versión de prompt',
  BudgetConfig: 'Presupuesto de IA',
  Conversation: 'Conversación',
  Semilla: 'Datos de prueba',
};

export function nombreEntidad(entidad: string): string {
  return NOMBRE_ENTIDAD[entidad] ?? entidad;
}

/** Formato de la acción que acepta la API (`producto.editado`). */
export const PATRON_ACCION = /^[a-z_]+(\.[a-z_]+)*$/;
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

/** Un valor del registro como texto corto: nunca se interpreta como HTML (React lo escapa). */
export function valorLegible(valor: unknown): string {
  if (valor === undefined) return '(no estaba)';
  if (valor === null) return '(vacío)';
  if (typeof valor === 'boolean') return valor ? 'sí' : 'no';
  const texto = typeof valor === 'string' ? valor : JSON.stringify(valor);
  return texto.length > LARGO_VALOR ? `${texto.slice(0, LARGO_VALOR)}…` : texto;
}

const RUTAS: Record<string, string> = {
  Product: '/productos',
  PriceList: '/listas',
  Client: '/clientes',
  Conversation: '/conversaciones',
};

/** La ficha del panel de la entidad auditada, si tiene una y el id es un UUID. */
export function rutaEntidad(entidad: string, entidadId: string | null): string | null {
  const base = RUTAS[entidad];
  return base && entidadId && esUuid(entidadId) ? `${base}/${entidadId}` : null;
}
