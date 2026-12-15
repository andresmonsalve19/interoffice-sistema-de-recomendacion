import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';

/** Un secreto es corto: un archivo más grande es un error de montaje, no un secreto. */
const TOPE_BYTES = 8192;

/**
 * Lee de un archivo las variables secretas que vengan como `<NOMBRE>_FILE` (un secreto de
 * Docker en /run/secrets/…): así el valor no aparece en `docker inspect` ni en el entorno que
 * heredan los procesos hijos (docs/03 §8 P4). Devuelve una copia de `variables` con `NOMBRE`
 * puesto y `NOMBRE_FILE` quitado; las demás variables no cambian.
 *
 * Solo para el servidor (usa `node:fs`): por eso no se exporta desde el índice del paquete.
 * Los errores nombran la variable, nunca el valor.
 */
export function leerSecretosDeArchivos(
  variables: NodeJS.ProcessEnv,
  nombres: readonly string[],
): NodeJS.ProcessEnv {
  const resultado: NodeJS.ProcessEnv = { ...variables };
  for (const nombre of nombres) {
    const variableArchivo = `${nombre}_FILE`;
    const ruta = variables[variableArchivo];
    if (ruta === undefined) continue;
    delete resultado[variableArchivo];
    if (variables[nombre] !== undefined) {
      throw new Error(`${nombre} y ${variableArchivo} no pueden venir juntas.`);
    }
    if (!isAbsolute(ruta)) {
      throw new Error(`${variableArchivo} debe ser una ruta absoluta.`);
    }
    let contenido: Buffer;
    try {
      contenido = readFileSync(ruta);
    } catch {
      throw new Error(`No se pudo leer el archivo de ${variableArchivo}.`);
    }
    if (contenido.length > TOPE_BYTES) {
      throw new Error(`El archivo de ${variableArchivo} es demasiado grande.`);
    }
    // Un editor o `echo` dejan un salto de línea al final: no es parte del secreto.
    const valor = contenido.toString('utf8').replace(/\r?\n$/, '');
    if (valor === '' || /[\r\n]/.test(valor)) {
      throw new Error(`El archivo de ${variableArchivo} está vacío o tiene varias líneas.`);
    }
    resultado[nombre] = valor;
  }
  return resultado;
}
