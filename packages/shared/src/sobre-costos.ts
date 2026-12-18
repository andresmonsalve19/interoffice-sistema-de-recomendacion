/**
 * El «sobre» de una credencial del gasto real de la IA (ADR-047). La API la cifra con la llave
 * pública de `worker-costos` y solo ese contenedor, que tiene la privada, la puede abrir: ni la
 * API ni el panel pueden volver a leer una clave pegada.
 *
 * Cifrado híbrido: una llave AES-256-GCM al azar cifra el texto (la cuenta de servicio de Google
 * pasa de lo que cabe en RSA) y RSA-OAEP con SHA-256 cifra esa llave. El proveedor va como dato
 * adicional autenticado: un sobre de OpenAI no se puede pasar por uno de Anthropic.
 *
 * Solo para Node (usa `node:crypto`): no se exporta desde el índice del paquete.
 */
import {
  constants,
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
} from 'node:crypto';

const VERSION = 1;
/** El texto más largo que se acepta (una cuenta de servicio de Google mide unos 2,4 KB). */
export const MAX_TEXTO_SOBRE = 16_000;

interface Sobre {
  v: number;
  k: string;
  iv: string;
  tag: string;
  c: string;
}

const OAEP = { padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' } as const;

/** Lo que el sobre ata sin cifrar: la versión y el proveedor. */
const datoAutenticado = (proveedor: string) => Buffer.from(`v${VERSION}|${proveedor}`, 'utf8');

/** Cifra `texto` para el proveedor con la llave pública (PEM). Devuelve el sobre en JSON. */
export function cerrarSobre(llavePublica: string, proveedor: string, texto: string): string {
  if (texto.length === 0 || texto.length > MAX_TEXTO_SOBRE) {
    throw new Error('La credencial está vacía o es demasiado larga.');
  }
  const publica = createPublicKey(llavePublica);
  const llave = randomBytes(32);
  const iv = randomBytes(12);
  const cifrador = createCipheriv('aes-256-gcm', llave, iv, { authTagLength: 16 });
  cifrador.setAAD(datoAutenticado(proveedor));
  const c = Buffer.concat([cifrador.update(texto, 'utf8'), cifrador.final()]);
  const sobre: Sobre = {
    v: VERSION,
    k: publicEncrypt({ key: publica, ...OAEP }, llave).toString('base64'),
    iv: iv.toString('base64'),
    tag: cifrador.getAuthTag().toString('base64'),
    c: c.toString('base64'),
  };
  return JSON.stringify(sobre);
}

/** Abre un sobre con la llave privada (PEM). Lanza un error sin el contenido si no se puede. */
export function abrirSobre(llavePrivada: string, proveedor: string, sobreJson: string): string {
  let sobre: Sobre;
  try {
    sobre = JSON.parse(sobreJson) as Sobre;
  } catch {
    throw new Error('El sobre de la credencial no es válido.');
  }
  if (
    sobre.v !== VERSION ||
    ![sobre.k, sobre.iv, sobre.tag, sobre.c].every((x) => typeof x === 'string')
  ) {
    throw new Error('El sobre de la credencial no es válido.');
  }
  try {
    const privada = createPrivateKey(llavePrivada);
    const llave = privateDecrypt({ key: privada, ...OAEP }, Buffer.from(sobre.k, 'base64'));
    const iv = Buffer.from(sobre.iv, 'base64');
    const etiqueta = Buffer.from(sobre.tag, 'base64');
    // Largos exactos: una etiqueta GCM corta se podría adivinar.
    if (llave.length !== 32 || iv.length !== 12 || etiqueta.length !== 16) throw new Error();
    const descifrador = createDecipheriv('aes-256-gcm', llave, iv, { authTagLength: 16 });
    descifrador.setAAD(datoAutenticado(proveedor));
    descifrador.setAuthTag(etiqueta);
    return Buffer.concat([
      descifrador.update(Buffer.from(sobre.c, 'base64')),
      descifrador.final(),
    ]).toString('utf8');
  } catch {
    // Sin el mensaje de crypto: no aporta y no debe ir a los logs.
    throw new Error('No se pudo abrir el sobre de la credencial (¿otra llave?).');
  }
}
