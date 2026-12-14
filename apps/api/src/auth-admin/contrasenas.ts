import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';
import { ErrorApi } from '../comun/error-api.js';

/**
 * Argon2id con los parámetros de docs/03 §2 (m = 64 MiB, t = 3), con el argon2 de Node 24
 * (`node:crypto`, sin dependencias nativas). El hash se guarda en el formato PHC estándar
 * (`$argon2id$v=19$m=65536,t=3,p=1$sal$hash`), el mismo de las librerías de argon2: si algún
 * día se cambia de implementación, los hashes guardados siguen sirviendo.
 */
export const PARAMETROS = { memoria: 65_536, pasadas: 3, paralelismo: 1 } as const;
const BYTES_SAL = 16;
const BYTES_HASH = 32;
/** Una contraseña más larga se rechaza antes de calcular nada (evita gastar CPU en basura). */
export const MAX_CONTRASENA = 256;

/**
 * Mínimo de 12 caracteres: con el TOTP obligatorio basta (NIST SP 800-63B pide 8 con un
 * segundo factor). Se cuentan puntos de código, no unidades UTF-16. Sin reglas de
 * composición: una frase larga es mejor que una contraseña corta con símbolos.
 */
export const MIN_CONTRASENA = 12;

/**
 * Cada cálculo usa 64 MiB y un hilo del threadpool de libuv, que comparte con `dns.lookup`
 * (conexiones a la BD), `fs` y `sharp`. Por eso hay tope de cálculos simultáneos (2, con
 * `UV_THREADPOOL_SIZE=8` en la imagen) y de solicitudes en espera: pasado el tope se responde
 * 503 enseguida, en vez de dejar crecer la cola. Así una ráfaga de intentos de inicio de sesión
 * no agota la memoria del VPS ni frena al resto de la API (revisión de la 3.2).
 */
export const MAX_SIMULTANEOS = 2;
export const MAX_EN_ESPERA = 20;
let enCurso = 0;
const enEspera: (() => void)[] = [];

async function conTurno<T>(tarea: () => Promise<T>): Promise<T> {
  if (enCurso >= MAX_SIMULTANEOS) {
    if (enEspera.length >= MAX_EN_ESPERA) {
      throw new ErrorApi(
        503,
        'servicio_ocupado',
        'Hay muchas solicitudes en este momento. Intente de nuevo en unos segundos.',
      );
    }
    await new Promise<void>((listo) => enEspera.push(listo));
  } else enCurso++;
  try {
    return await tarea();
  } finally {
    const siguiente = enEspera.shift();
    if (siguiente) siguiente();
    else enCurso--;
  }
}

interface Parametros {
  memoria: number;
  pasadas: number;
  paralelismo: number;
}

function calcular(contrasena: string, sal: Buffer, p: Parametros, largo: number) {
  return conTurno(
    () =>
      new Promise<Buffer>((resolver, rechazar) => {
        argon2(
          'argon2id',
          {
            message: Buffer.from(contrasena, 'utf8'),
            nonce: sal,
            memory: p.memoria,
            passes: p.pasadas,
            parallelism: p.paralelismo,
            tagLength: largo,
          },
          (error, hash) => (error ? rechazar(error) : resolver(hash)),
        );
      }),
  );
}

const b64 = (bytes: Buffer) => bytes.toString('base64').replace(/=+$/, '');

export async function hashContrasena(contrasena: string): Promise<string> {
  if (contrasena.length > MAX_CONTRASENA) throw new Error('Contraseña demasiado larga');
  const sal = randomBytes(BYTES_SAL);
  const hash = await calcular(contrasena, sal, PARAMETROS, BYTES_HASH);
  const { memoria: m, pasadas: t, paralelismo: p } = PARAMETROS;
  return `$argon2id$v=19$m=${m},t=${t},p=${p}$${b64(sal)}$${b64(hash)}`;
}

const FORMATO_PHC =
  /^\$argon2id\$v=19\$m=(\d{1,7}),t=(\d{1,2}),p=(\d{1,2})\$([A-Za-z0-9+/]{11,64})\$([A-Za-z0-9+/]{22,128})$/;

/** Límites de lo que se acepta leer de la BD: un hash alterado no puede pedir 4 GiB de memoria. */
const MAX_MEMORIA = 262_144;
const MAX_PASADAS = 10;

/** Compara en tiempo constante. Un hash con formato inválido da `false`, no una excepción. */
export async function verificarContrasena(hashGuardado: string, contrasena: string) {
  const partes = FORMATO_PHC.exec(hashGuardado);
  if (!partes || contrasena.length > MAX_CONTRASENA) return false;
  const [, m, t, p, sal, hash] = partes;
  const parametros = { memoria: Number(m), pasadas: Number(t), paralelismo: Number(p) };
  if (
    parametros.memoria < 8 * parametros.paralelismo ||
    parametros.memoria > MAX_MEMORIA ||
    parametros.pasadas < 1 ||
    parametros.pasadas > MAX_PASADAS ||
    parametros.paralelismo < 1
  ) {
    return false;
  }
  const esperado = Buffer.from(hash!, 'base64');
  const calculado = await calcular(
    contrasena,
    Buffer.from(sal!, 'base64'),
    parametros,
    esperado.length,
  );
  return timingSafeEqual(calculado, esperado);
}
