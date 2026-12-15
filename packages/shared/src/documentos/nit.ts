/**
 * Dígito de verificación (DV) del NIT según el algoritmo de la DIAN.
 * Detalle en context/08-clientes-y-asignacion.md § "Algoritmo DV (DIAN)".
 */

/** Pesos DIAN, aplicados desde el dígito más a la derecha. */
const PESOS = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71] as const;

/** Quita los separadores de formato habituales (puntos, espacios, comas). */
function limpiar(nit: string): string {
  return nit.replace(/[.\s,]/g, '');
}

/**
 * Calcula el DV de un NIT (sin DV). Acepta puntos, espacios y comas de formato.
 * @throws RangeError si el NIT no tiene entre 1 y 15 dígitos.
 */
export function calcularDvNit(nit: string): number {
  const digitos = limpiar(nit);
  if (!/^\d{1,15}$/.test(digitos)) {
    throw new RangeError('El NIT debe tener entre 1 y 15 dígitos.');
  }

  let suma = 0;
  for (let i = 0; i < digitos.length; i++) {
    const digito = Number(digitos[digitos.length - 1 - i]);
    suma += digito * (PESOS[i] ?? 0);
  }

  const residuo = suma % 11;
  return residuo < 2 ? residuo : 11 - residuo;
}

/**
 * Valida un NIT con su DV, ya sea en un solo texto ("800197268-4")
 * o con el DV aparte. Nunca lanza: las entradas mal formadas son inválidas.
 */
export function esNitValido(nit: string, dv?: number): boolean {
  let numero = nit;
  let digitoVerificacion = dv;

  if (digitoVerificacion === undefined) {
    const partes = limpiar(nit).split('-');
    if (partes.length !== 2 || !/^\d$/.test(partes[1] ?? '')) return false;
    numero = partes[0] ?? '';
    digitoVerificacion = Number(partes[1]);
  }

  if (!Number.isInteger(digitoVerificacion) || digitoVerificacion < 0 || digitoVerificacion > 9) {
    return false;
  }

  try {
    return calcularDvNit(numero) === digitoVerificacion;
  } catch {
    return false;
  }
}
