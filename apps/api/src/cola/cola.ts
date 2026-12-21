import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import {
  COLA_AVISO_COPIA_COMERCIAL,
  COLA_ENVIAR_COTIZACION,
  COLA_MONITOR_IA,
  COLA_SOLICITUD_ASESOR,
  OPCIONES_COLA_AVISO_COPIA,
  OPCIONES_COLA_COTIZACION,
  OPCIONES_COLA_IMPORTACION,
  OPCIONES_COLA_MONITOR_IA,
  OPCIONES_COLA_SOLICITUD_ASESOR,
} from '@interoffice/shared';
import { PgBoss } from 'pg-boss';
import { ENTORNO } from '../configuracion.js';
import type { Entorno } from '../entorno.js';

/** Quien manda trabajos al worker. Las pruebas lo cambian por uno en memoria. */
export interface Encolador {
  /** Encola `datos` en `cola`. Lanza si la cola no responde. */
  enviar(cola: string, datos: object): Promise<void>;
}

export const ENCOLADOR = Symbol('ENCOLADOR');

/**
 * Opciones con que se crea cada cola si el worker aún no lo hizo (él las pone al día al
 * arrancar). Las de la importación son las de defecto.
 */
const OPCIONES_COLA: Readonly<Record<string, object>> = {
  [COLA_ENVIAR_COTIZACION]: OPCIONES_COLA_COTIZACION,
  [COLA_AVISO_COPIA_COMERCIAL]: OPCIONES_COLA_AVISO_COPIA,
  [COLA_MONITOR_IA]: OPCIONES_COLA_MONITOR_IA,
  [COLA_SOLICITUD_ASESOR]: OPCIONES_COLA_SOLICITUD_ASESOR,
};

/** Tiempo máximo para encolar: si pg-boss no responde, la subida falla con 503. */
const TIEMPO_ENVIO_MS = 10_000;

/**
 * Encola con pg-boss (ADR-009; desde la 6.3 también el envío de la cotización, ADR-023). Solo envía: no atiende colas, no programa nada ni mantiene el
 * esquema (eso lo hacen los workers). Arranca con el primer envío, así la API sube aunque la
 * cola no esté lista, y crea la cola si el worker aún no lo hizo.
 */
@Injectable()
export class EncoladorPgBoss implements Encolador, OnApplicationShutdown {
  private readonly registro = new Logger(EncoladorPgBoss.name);
  private inicio: Promise<PgBoss> | undefined;
  private readonly colasListas = new Set<string>();

  constructor(@Inject(ENTORNO) private readonly entorno: Entorno) {}

  private iniciar(): Promise<PgBoss> {
    this.inicio ??= (async () => {
      const boss = new PgBoss({
        connectionString: this.entorno.DATABASE_URL,
        schema: 'pgboss',
        createSchema: false,
        migrate: false,
        supervise: false,
        schedule: false,
        max: 2,
      });
      boss.on('error', (error: Error) => {
        // Solo el nombre: el mensaje de la conexión podría traer la URL.
        this.registro.error(`Error de pg-boss (${error.name}).`);
      });
      await boss.start();
      return boss;
    })().catch((error: unknown) => {
      this.inicio = undefined;
      throw error;
    });
    return this.inicio;
  }

  async enviar(cola: string, datos: object): Promise<void> {
    let reloj: NodeJS.Timeout | undefined;
    const vencido = new Promise<never>((_, rechazar) => {
      reloj = setTimeout(
        () => rechazar(new Error('pg-boss no respondió a tiempo')),
        TIEMPO_ENVIO_MS,
      );
    });
    try {
      await Promise.race([this.enviarSinTope(cola, datos), vencido]);
    } finally {
      clearTimeout(reloj);
    }
  }

  private async enviarSinTope(cola: string, datos: object) {
    const boss = await this.iniciar();
    if (!this.colasListas.has(cola)) {
      // createQueue no es idempotente en pg-boss 12; si el worker la crea a la vez, falla y se
      // vuelve a mirar.
      if (!(await boss.getQueue(cola))) {
        const opciones = OPCIONES_COLA[cola] ?? OPCIONES_COLA_IMPORTACION;
        await boss.createQueue(cola, opciones).catch(async (error: unknown) => {
          if (!(await boss.getQueue(cola))) throw error;
        });
      }
      this.colasListas.add(cola);
    }
    const id = await boss.send(cola, datos);
    if (id === null) throw new Error('pg-boss no aceptó el trabajo');
  }

  async onApplicationShutdown() {
    const inicio = this.inicio;
    this.inicio = undefined;
    if (inicio) await (await inicio.catch(() => null))?.stop({ graceful: false, timeout: 5_000 });
  }
}
