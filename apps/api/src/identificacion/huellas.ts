import { createHmac, hkdfSync } from 'node:crypto';

/**
 * HMAC de los datos de la identificación que no se guardan en claro (ADR-010): la IP de la
 * sesión, las claves del limitador (IP o documento) y la etiqueta del cliente. Cada uso tiene su
 * propia clave, derivada de MASTER_KEY con HKDF: no hace falta otro secreto en el `.env`, y la
 * BD sola no basta para probar documentos contra los hashes. (El código del correo se quitó en
 * la 0.12, ADR-036.)
 */
export class Huellas {
  private readonly claveIp: Buffer;
  private readonly claveLimite: Buffer;
  private readonly claveEtiqueta: Buffer;

  constructor(maestra: Buffer) {
    this.claveIp = derivar(maestra, 'interoffice:ip-cliente');
    this.claveLimite = derivar(maestra, 'interoffice:limite');
    this.claveEtiqueta = derivar(maestra, 'interoffice:etiqueta-cliente');
  }

  ip(ip: string): string {
    return hmac(this.claveIp, ip);
  }

  /**
   * Etiqueta corta y estable del cliente, la misma en todas sus sesiones: la web ata a ella el
   * borrador guardado al terminar la sesión (docs/03 §32). Con la clave, no deja ubicar el id.
   */
  etiquetaCliente(clienteId: string): string {
    return hmac(this.claveEtiqueta, clienteId).slice(0, 16);
  }

  /** Clave de una regla del limitador: `<regla>:<hmac del valor>`. */
  limite(regla: string, valor: string): string {
    return `${regla}:${hmac(this.claveLimite, `${regla}:${valor}`)}`;
  }
}

function derivar(maestra: Buffer, proposito: string): Buffer {
  return Buffer.from(hkdfSync('sha256', maestra, Buffer.alloc(0), proposito, 32));
}

function hmac(clave: Buffer, texto: string): string {
  return createHmac('sha256', clave).update(texto, 'utf8').digest('hex');
}
