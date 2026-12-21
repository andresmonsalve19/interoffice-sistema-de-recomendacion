/**
 * El envío de la cotización por correo (tarea 6.3, ADR-023). La API guarda la cotización con los
 * precios de la lista de la sesión y encola su id; aquí se arma el PDF solo con lo guardado y se
 * envía a los destinatarios que fijó la API: el cliente y los de Configuración (ADR-050).
 * Reintentos con espera creciente: un servidor de correo caído suele volver pronto.
 */
import { conRegistro, type RegistrarCorreo, sinRegistro } from './registro.js';
import {
  cargarCotizacion,
  correoCotizacion,
  generarPdf,
  nombreArchivo,
} from '@interoffice/cotizacion';
import type { ClientePrisma } from '@interoffice/db';
import { reportarError } from '@interoffice/shared/errores-remotos';
import {
  COLA_ENVIAR_COTIZACION,
  contarDestinos,
  type DestinosCorreo,
  OPCIONES_COLA_COTIZACION,
  repartirDestinos,
  type TrabajoEnvioCotizacion,
} from '@interoffice/shared';
import type { PgBoss } from 'pg-boss';
import { z } from 'zod';

/** Lo que el worker necesita del correo: un mensaje con un adjunto en memoria. */
export interface EnviadorCotizacion {
  enviar(mensaje: {
    /** El cliente y los demás; de la copia oculta, el cliente no ve a nadie. */
    destinos: DestinosCorreo;
    asunto: string;
    texto: string;
    adjunto: { nombre: string; datos: Buffer };
    /**
     * Configuración (ADR-042): el correo que recibe las respuestas, si se fijó, y el de comercial
     * (adonde van si nadie fijó otro).
     */
    respuestas?: string | null;
    comercial?: string;
  }): Promise<void>;
}

/** `SIN_MARCA`: el correo salió, pero no se pudo guardar que salió (no se reintenta). */
export type ResultadoEnvio = 'ENVIADA' | 'SIN_MARCA' | 'YA_ENVIADA' | 'NO_EXISTE';

/** Veces que se intenta guardar `ENVIADA` después de que el correo salió. */
const INTENTOS_MARCA = 3;
/** Pausa antes del 2.º y el 3.er intento de la marca. */
const PAUSA_MARCA_MS = [250, 1000] as const;

const esperar = (ms: number) => new Promise<void>((listo) => setTimeout(listo, ms));

/**
 * Envía la cotización si aún no salió. Si algo falla antes de que el correo salga, lanza el
 * error (pg-boss reintenta) y en el último intento la deja `FALLIDA` para que el panel lo
 * muestre. Si el correo ya salió y lo que falla es guardar `ENVIADA`, no lanza: un reintento lo
 * enviaría otra vez. El envío es «al menos una vez»: si el proceso muere justo entre el SMTP y
 * la marca, el reintento lo repite (ADR-023).
 */
export async function enviarCotizacion(
  bd: ClientePrisma,
  enviador: EnviadorCotizacion,
  cotizacionId: string,
  opciones: {
    ultimoIntento: boolean;
    ahora?: () => Date;
    /** Solo pruebas: la pausa antes del intento `n` de la marca. */
    pausa?: (intento: number) => number;
  },
): Promise<ResultadoEnvio> {
  try {
    const cotizacion = await bd.quote.findUnique({
      where: { id: cotizacionId },
      select: {
        envioEstado: true,
        enviadaA: true,
        copiaA: true,
        otrosPara: true,
        cc: true,
        cco: true,
      },
    });
    if (!cotizacion || cotizacion.enviadaA.length === 0) return 'NO_EXISTE';
    if (cotizacion.envioEstado === 'ENVIADA') return 'YA_ENVIADA';
    // Guardada sin correo por un tope (ADR-023): la API no la encola; si llega, no se envía.
    if (cotizacion.envioEstado === 'NO_ENVIADA') return 'NO_EXISTE';
    const datos = await cargarCotizacion(bd, cotizacionId);
    if (!datos) return 'NO_EXISTE';
    const { asunto, texto } = correoCotizacion(datos);
    await enviador.enviar({
      destinos: repartirDestinos(cotizacion.enviadaA, {
        para: cotizacion.otrosPara,
        cc: cotizacion.cc,
        // `copiaA`: las cotizaciones de antes de la 0.26 que aún no salían.
        cco: cotizacion.copiaA ? [...cotizacion.cco, cotizacion.copiaA] : cotizacion.cco,
      }),
      asunto,
      texto,
      adjunto: { nombre: nombreArchivo(datos.numero), datos: await generarPdf(datos) },
      respuestas: datos.presentacion?.empresa.correoRespuestas ?? null,
      ...(datos.presentacion ? { comercial: datos.presentacion.empresa.correoComercial } : {}),
    });
  } catch (error) {
    if (opciones.ultimoIntento) {
      // Si la BD es la que falla, esto también puede fallar: el error que se lanza es el primero.
      await bd.quote
        .updateMany({
          where: { id: cotizacionId, envioEstado: { not: 'ENVIADA' } },
          data: { envioEstado: 'FALLIDA' },
        })
        .catch(() => undefined);
    }
    throw error;
  }
  const enviadaAt = (opciones.ahora ?? (() => new Date()))();
  for (let intento = 1; intento <= INTENTOS_MARCA; intento += 1) {
    // Un corte breve de la BD no gasta los tres intentos de una vez: 0, 250 ms y 1 s.
    if (intento > 1) await esperar(opciones.pausa?.(intento) ?? PAUSA_MARCA_MS[intento - 2] ?? 0);
    try {
      await bd.quote.update({
        where: { id: cotizacionId },
        data: { envioEstado: 'ENVIADA', enviadaAt },
      });
      return 'ENVIADA';
    } catch {
      // Se intenta de nuevo; el correo ya salió.
    }
  }
  return 'SIN_MARCA';
}

/** `to`, `cc` y `bcc` de nodemailer: sin copias, no van. */
export function encabezadosDe({ para, cc, cco }: DestinosCorreo) {
  return {
    to: para,
    ...(cc.length > 0 ? { cc } : {}),
    ...(cco.length > 0 ? { bcc: cco } : {}),
  };
}

/**
 * El enviador SMTP: remitente fijo (no se lee) y las respuestas, en este orden, al correo de
 * respuestas de Configuración, al de `CORREO_RESPUESTAS` (el piloto, context/12 C3) o al de
 * comercial (de Configuración; `respuestas` si el mensaje no lo trae).
 */
export function enviadorSmtp(
  transporte: { sendMail(mensaje: object): Promise<unknown> },
  remitente: string,
  respuestas: string,
  /** `CORREO_RESPUESTAS` solo si el `.env` lo fijó; si no, `null`. */
  respuestasEntorno: string | null = null,
  /** Anota cada envío para el tablero (ADR-044). */
  registrar: RegistrarCorreo = sinRegistro,
): EnviadorCotizacion {
  return {
    async enviar({ destinos, asunto, texto, adjunto, respuestas: fijado, comercial }) {
      await conRegistro(registrar, 'COTIZACION', contarDestinos(destinos), () =>
        transporte.sendMail({
          from: remitente,
          ...encabezadosDe(destinos),
          replyTo: fijado ?? respuestasEntorno ?? comercial ?? respuestas,
          subject: asunto,
          text: texto,
          attachments: [
            { filename: adjunto.nombre, content: adjunto.datos, contentType: 'application/pdf' },
          ],
        }),
      );
    },
  };
}

const esquemaTrabajo = z.object({ cotizacionId: z.uuid() });

/**
 * Como en la importación: crea la cola que falta y pone al día la que ya existe. `createQueue`
 * no es idempotente en pg-boss 12: si la API la crea a la vez, falla y se pone al día.
 */
async function asegurarCola(boss: PgBoss) {
  if (!(await boss.getQueue(COLA_ENVIAR_COTIZACION))) {
    const creada = await boss
      .createQueue(COLA_ENVIAR_COTIZACION, OPCIONES_COLA_COTIZACION)
      .then(() => true)
      .catch(async (error: unknown) => {
        if (!(await boss.getQueue(COLA_ENVIAR_COTIZACION))) throw error;
        return false;
      });
    if (creada) return;
  }
  await boss.updateQueue(COLA_ENVIAR_COTIZACION, OPCIONES_COLA_COTIZACION);
}

/** Escucha la cola. `log` no recibe datos del cliente: solo ids internos y el tipo de error. */
export async function iniciarColaCotizaciones(
  boss: PgBoss,
  bd: ClientePrisma,
  enviador: EnviadorCotizacion,
  log: (texto: string) => void,
) {
  await asegurarCola(boss);
  await boss.work<TrabajoEnvioCotizacion>(
    COLA_ENVIAR_COTIZACION,
    { localConcurrency: 2 },
    async (jobs) => {
      for (const job of jobs) {
        const datos = esquemaTrabajo.safeParse(job.data);
        if (!datos.success) {
          log(`[correos] trabajo de cotización inválido (${job.id}).`);
          continue;
        }
        const id = datos.data.cotizacionId;
        try {
          const resultado = await enviarCotizacion(bd, enviador, id, {
            ultimoIntento: esUltimoIntento(job.retryCount),
          });
          log(`[correos] cotización ${id}: ${resultado}.`);
        } catch (error) {
          log(
            `[correos] cotización ${id}: falló el intento ${job.retryCount + 1} (${tipo(error)}).`,
          );
          // A Sentry solo la falla definitiva: los reintentos son esperables (SMTP caído un rato).
          if (esUltimoIntento(job.retryCount)) {
            reportarError(error, { cola: COLA_ENVIAR_COTIZACION });
          }
          throw error;
        }
      }
    },
  );
}

/**
 * pg-boss cuenta en `retryCount` los reintentos ya hechos: el primer intento es 0 y el último es
 * `retryLimit`.
 */
export function esUltimoIntento(retryCount: number): boolean {
  return retryCount >= OPCIONES_COLA_COTIZACION.retryLimit;
}

/** Solo el tipo y el código: el mensaje del SMTP puede traer el correo del destinatario. */
function tipo(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const codigo = (error as { code?: unknown }).code;
  return typeof codigo === 'string' ? `${error.name} ${codigo}` : error.name;
}
