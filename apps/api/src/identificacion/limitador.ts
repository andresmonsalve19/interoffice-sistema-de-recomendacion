import { Inject, Injectable } from '@nestjs/common';
import type { ClientePrisma } from '@interoffice/db';
import { ErrorApi } from '../comun/error-api.js';
import { PRISMA, RELOJ, type Reloj } from '../configuracion.js';
import type { Huellas } from './huellas.js';
import { HUELLAS } from './tokens.js';

export interface Regla {
  /** Nombre estable: va en la clave guardada. */
  nombre: string;
  max: number;
  ventanaMs: number;
  /** Lo que ve la persona al pasarse (sin datos: ni la IP ni el documento). */
  mensaje: string;
}

const MINUTO = 60_000;
const HORA = 60 * MINUTO;

/**
 * Límites de la identificación del cliente (docs/03 §2 y §15). Los de identificar y los del
 * código son los de docs/03; los de registro y verificación son provisionales (context/12 B32).
 */
export const REGLAS = {
  identificarIp: {
    nombre: 'identificar-ip',
    max: 10,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Demasiados intentos desde esta conexión. Espere unos minutos.',
  },
  identificarDocumento: {
    nombre: 'identificar-documento',
    max: 5,
    ventanaMs: HORA,
    mensaje: 'Demasiados intentos con ese documento. Intente más tarde.',
  },
  registroIp: {
    nombre: 'registro-ip',
    max: 5,
    ventanaMs: HORA,
    mensaje: 'Demasiados registros desde esta conexión. Intente más tarde.',
  },
  verificarIp: {
    nombre: 'verificar-ip',
    max: 30,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Demasiados intentos desde esta conexión. Espere unos minutos.',
  },
  codigoMinuto: {
    nombre: 'codigo-minuto',
    max: 1,
    ventanaMs: MINUTO,
    mensaje: 'Ya le enviamos un código. Espere un minuto antes de pedir otro.',
  },
  codigoHora: {
    nombre: 'codigo-hora',
    max: 5,
    ventanaMs: HORA,
    mensaje: 'Pidió demasiados códigos. Intente en una hora.',
  },
} as const satisfies Record<string, Regla>;

/** Las filas de más de un día se borran (ninguna ventana es más larga). */
const RETENCION_MS = 24 * HORA;

/** Una de cada tantas llamadas borra las filas viejas (sin job aparte). */
const PROBABILIDAD_LIMPIEZA = 0.01;

/**
 * Límite de intentos por ventana deslizante, en PostgreSQL (`RateLimitHit`): funciona igual
 * con varias instancias de la API y sobrevive a un reinicio. Cada clave lleva un HMAC del
 * valor (IP, documento o cliente), nunca el valor.
 */
@Injectable()
export class Limitador {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(HUELLAS) private readonly huellas: Huellas,
  ) {}

  /**
   * Cuenta un intento en cada regla, o ninguno: si alguna ya llegó a su máximo, responde 429
   * con su mensaje y no anota nada (pasarse no alarga el bloqueo).
   */
  async consumir(entradas: readonly { regla: Regla; valor: string }[]): Promise<void> {
    const ahora = this.reloj();
    const claves = entradas
      .map((e) => ({ ...e, clave: this.huellas.limite(e.regla.nombre, e.valor) }))
      // En orden: dos solicitudes con las mismas claves no se bloquean mutuamente.
      .sort((a, b) => (a.clave < b.clave ? -1 : a.clave > b.clave ? 1 : 0));
    const excedida = await this.bd.$transaction(async (tx) => {
      for (const { clave } of claves) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${clave}, 0))`;
      }
      for (const { regla, clave } of claves) {
        const usados = await tx.rateLimitHit.count({
          where: { clave, createdAt: { gt: new Date(ahora - regla.ventanaMs) } },
        });
        if (usados >= regla.max) return regla;
      }
      await tx.rateLimitHit.createMany({
        data: claves.map(({ clave }) => ({ clave, createdAt: new Date(ahora) })),
      });
      return null;
    });
    if (excedida) throw new ErrorApi(429, 'demasiados_intentos', excedida.mensaje);
    if (Math.random() < PROBABILIDAD_LIMPIEZA) await this.limpiar();
  }

  /** Borra las filas que ya no cuentan en ninguna ventana. */
  async limpiar(): Promise<number> {
    const { count } = await this.bd.rateLimitHit.deleteMany({
      where: { createdAt: { lt: new Date(this.reloj() - RETENCION_MS) } },
    });
    return count;
  }
}
