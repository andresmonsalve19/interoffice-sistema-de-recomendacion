import { Prisma } from '@interoffice/db';
import { ErrorApi } from './error-api.js';

/** Código de un error conocido de Prisma (`P2002`…), o null si es otro error. */
export function codigoPrisma(error: unknown): string | null {
  return error instanceof Prisma.PrismaClientKnownRequestError ? error.code : null;
}

/** Mensajes para los errores esperables de una escritura. */
export interface MensajesBd {
  /** Clave única repetida (P2002). */
  duplicado?: string;
  /** Una fila relacionada impide el cambio (P2003, P2014). */
  enUso?: string;
  /** La fila ya no existe (P2025). */
  noEncontrado?: string;
}

/**
 * Traduce un error de la BD a una respuesta para la persona (409 o 404). Si no es uno de los
 * esperados, lo vuelve a lanzar tal cual: el filtro de errores lo responde como 500.
 */
export function traducirErrorBd(error: unknown, mensajes: MensajesBd): never {
  const codigo = codigoPrisma(error);
  if (codigo === 'P2002' && mensajes.duplicado) {
    throw new ErrorApi(409, 'duplicado', mensajes.duplicado);
  }
  if ((codigo === 'P2003' || codigo === 'P2014') && mensajes.enUso) {
    throw new ErrorApi(409, 'en_uso', mensajes.enUso);
  }
  // Bloqueo mutuo o conflicto de escritura (P2034): PostgreSQL deshizo una de las dos.
  if (codigo === 'P2034') {
    throw new ErrorApi(409, 'conflicto', 'Otro cambio se cruzó con este. Intente de nuevo.');
  }
  if (codigo === 'P2025' && mensajes.noEncontrado) {
    throw new ErrorApi(404, 'no_encontrado', mensajes.noEncontrado);
  }
  throw error;
}

/** 404 con el código estable de la API. */
export function noEncontrado(mensaje: string): ErrorApi {
  return new ErrorApi(404, 'no_encontrado', mensaje);
}
