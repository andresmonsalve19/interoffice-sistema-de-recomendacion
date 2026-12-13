import { Prisma } from '@interoffice/db';
import { ErrorApi } from './error-api.js';

/** Código de un error conocido de Prisma (`P2002`…), o null si es otro error. */
export function codigoPrisma(error: unknown): string | null {
  return error instanceof Prisma.PrismaClientKnownRequestError ? error.code : null;
}

/** SQLSTATE de PostgreSQL: bloqueo mutuo y falla de serialización. */
const CONFLICTOS_PG = new Set(['40P01', '40001']);

/**
 * ¿PostgreSQL deshizo la transacción por un cruce con otra? Prisma lo da como P2034, salvo
 * en una consulta cruda (`$queryRaw`), donde llega como P2010 con el SQLSTATE adentro.
 */
function esConflicto(error: unknown, codigo: string | null): boolean {
  if (codigo === 'P2034') return true;
  const sqlstate = sqlstateCrudo(error);
  return sqlstate !== null && CONFLICTOS_PG.has(sqlstate);
}

/** SQLSTATE de PostgreSQL de una consulta cruda que falló (P2010), o null. */
export function sqlstateCrudo(error: unknown): string | null {
  if (codigoPrisma(error) !== 'P2010') return null;
  const meta = (error as Prisma.PrismaClientKnownRequestError).meta as
    { driverAdapterError?: { cause?: { originalCode?: unknown } } } | undefined;
  const sqlstate = meta?.driverAdapterError?.cause?.originalCode;
  return typeof sqlstate === 'string' ? sqlstate : null;
}

/** Mensajes para los errores esperables de una escritura. */
export interface MensajesBd {
  /** Clave única repetida (P2002). */
  duplicado?: string;
  /** Campo al que se ata el duplicado (va en `detalles`, para marcarlo en el formulario). */
  campoDuplicado?: string;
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
    const detalles = mensajes.campoDuplicado
      ? [{ campo: mensajes.campoDuplicado, mensaje: mensajes.duplicado }]
      : undefined;
    throw new ErrorApi(409, 'duplicado', mensajes.duplicado, detalles);
  }
  if ((codigo === 'P2003' || codigo === 'P2014') && mensajes.enUso) {
    throw new ErrorApi(409, 'en_uso', mensajes.enUso);
  }
  // Bloqueo mutuo o conflicto de escritura: PostgreSQL deshizo una de las dos.
  if (esConflicto(error, codigo)) {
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
