/**
 * Regla única del correo de un cliente (importación y registro). Solo ASCII: así la minúscula de
 * JS coincide con `lower()` de PostgreSQL (CHECK `email = lower(email)` de la BD) y no hay letras
 * parecidas de otros alfabetos.
 */

/** RFC 5321: 254 en total y 64 en la parte local. */
export const LARGO_MAXIMO_CORREO = 254;
const LARGO_MAXIMO_LOCAL = 64;

/** Parte local "dot-atom": sin punto al inicio, al final ni dos seguidos. */
const ATOMO = "[a-z0-9!#$%&'*+/=?^_`{|}~-]+";
/** Etiqueta de dominio: letras, dígitos y guiones internos, máximo 63. */
const ETIQUETA = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const CORREO = new RegExp(`^${ATOMO}(?:\\.${ATOMO})*@${ETIQUETA}(?:\\.${ETIQUETA})+$`);

/** Recorta, quita un "mailto:" inicial y pasa a minúsculas solo las letras ASCII. */
export function normalizarCorreo(texto: string): string {
  return texto
    .trim()
    .replace(/^mailto:/i, '')
    .replace(/[A-Z]/g, (letra) => letra.toLowerCase());
}

/** Valida un correo ya normalizado. */
export function esCorreoValido(correo: string): boolean {
  if (correo.length > LARGO_MAXIMO_CORREO) return false;
  const arroba = correo.indexOf('@');
  if (arroba < 1 || arroba > LARGO_MAXIMO_LOCAL) return false;
  return CORREO.test(correo);
}
