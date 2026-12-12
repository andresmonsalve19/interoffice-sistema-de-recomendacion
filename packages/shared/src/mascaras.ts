/**
 * Máscaras de datos personales para mostrarlos sin revelarlos (docs/03 §9): en la vista previa de
 * una importación de clientes y, más adelante, en la identificación del cliente.
 */

/** "ana.perez@ejemplo.co" → "a***@ejemplo.co". Sin arroba, solo asteriscos. */
export function enmascararCorreo(correo: string): string {
  const arroba = correo.lastIndexOf('@');
  if (arroba < 1) return '***';
  return `${correo.slice(0, 1)}***${correo.slice(arroba)}`;
}

/** Dígitos que se muestran del documento: pocos, para reconocerlo sin poder buscarlo. */
const DIGITOS_VISIBLES = 3;

/** "900123456" → "***456". Uno muy corto queda solo con asteriscos. */
export function enmascararDocumento(documento: string): string {
  if (documento.length <= DIGITOS_VISIBLES * 2) return '***';
  return `***${documento.slice(-DIGITOS_VISIBLES)}`;
}
