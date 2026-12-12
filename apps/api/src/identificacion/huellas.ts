import { createHmac, hkdfSync, randomInt, timingSafeEqual } from 'node:crypto';
import { DIGITOS_CODIGO } from '@interoffice/shared';

/**
 * HMAC de los datos de la identificación que no se guardan en claro (ADR-010): el código del
 * correo, la IP de la sesión y las claves del limitador (IP o documento). Cada uso tiene su
 * propia clave, derivada de MASTER_KEY con HKDF: no hace falta otro secreto en el `.env`, y la
 * BD sola no basta para probar códigos o documentos contra los hashes.
 */
export class Huellas {
  private readonly claveCodigo: Buffer;
  private readonly claveIp: Buffer;
  private readonly claveLimite: Buffer;

  constructor(maestra: Buffer) {
    this.claveCodigo = derivar(maestra, 'interoffice:codigo-cliente');
    this.claveIp = derivar(maestra, 'interoffice:ip-cliente');
    this.claveLimite = derivar(maestra, 'interoffice:limite');
  }

  /** El código ligado a su sesión: el mismo código en otra sesión da otro hash. */
  codigo(sesionId: string, codigo: string): string {
    return hmac(this.claveCodigo, `${sesionId}:${codigo}`);
  }

  /** ¿`codigo` es el del hash? En tiempo constante. */
  codigoCorrecto(sesionId: string, codigo: string, hash: string): boolean {
    const esperado = Buffer.from(hash, 'hex');
    const dado = Buffer.from(this.codigo(sesionId, codigo), 'hex');
    return esperado.length === dado.length && timingSafeEqual(esperado, dado);
  }

  ip(ip: string): string {
    return hmac(this.claveIp, ip);
  }

  /** Clave de una regla del limitador: `<regla>:<hmac del valor>`. */
  limite(regla: string, valor: string): string {
    return `${regla}:${hmac(this.claveLimite, `${regla}:${valor}`)}`;
  }
}

/** Código de 6 dígitos al azar (CSPRNG), con ceros a la izquierda. */
export function nuevoCodigo(): string {
  return randomInt(0, 10 ** DIGITOS_CODIGO)
    .toString()
    .padStart(DIGITOS_CODIGO, '0');
}

function derivar(maestra: Buffer, proposito: string): Buffer {
  return Buffer.from(hkdfSync('sha256', maestra, Buffer.alloc(0), proposito, 32));
}

function hmac(clave: Buffer, texto: string): string {
  return createHmac('sha256', clave).update(texto, 'utf8').digest('hex');
}
