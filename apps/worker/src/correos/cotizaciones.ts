/**
 * El envío de la cotización por correo (tarea 6.3, ADR-023). La API guarda la cotización con los
 * precios de la lista de la sesión y encola su id; aquí se arma el PDF solo con lo guardado y se
 * envía a los destinatarios que fijó la API. Reintentos con espera creciente: un servidor de
 * correo caído suele volver pronto.
 */
import {
  cargarCotizacion,
  correoCotizacion,
  generarPdf,
  nombreArchivo,
} from '@interoffice/cotizacion';
import type { ClientePrisma } from '@interoffice/db';
import {
  COLA_ENVIAR_COTIZACION,
  CORREO_COMERCIAL,
  OPCIONES_COLA_COTIZACION,
  type TrabajoEnvioCotizacion,
} from '@interoffice/shared';
import type { PgBoss } from 'pg-boss';
import { z } from 'zod';

/** Lo que el worker necesita del correo: un mensaje con un adjunto en memoria. */
export interface EnviadorCotizacion {
  enviar(mensaje: {
    para: string[];
    asunto: string;
    texto: string;
    adjunto: { nombre: string; datos: Buffer };
  }): Promise<void>;
}

export type ResultadoEnvio = 'ENVIADA' | 'YA_ENVIADA' | 'NO_EXISTE';

/**
 * Envía la cotización si aún no salió. Si el correo falla, lanza el error (pg-boss reintenta);
 * en el último intento la deja `FALLIDA` para que el panel lo muestre.
 */
export async function enviarCotizacion(
  bd: ClientePrisma,
  enviador: EnviadorCotizacion,
  cotizacionId: string,
  opciones: { ultimoIntento: boolean; ahora?: () => Date },
): Promise<ResultadoEnvio> {
  const cotizacion = await bd.quote.findUnique({
    where: { id: cotizacionId },
    select: { envioEstado: true, enviadaA: true },
  });
  if (!cotizacion || cotizacion.enviadaA.length === 0) return 'NO_EXISTE';
  if (cotizacion.envioEstado === 'ENVIADA') return 'YA_ENVIADA';
  const datos = await cargarCotizacion(bd, cotizacionId);
  if (!datos) return 'NO_EXISTE';
  try {
    const { asunto, texto } = correoCotizacion(datos);
    await enviador.enviar({
      para: cotizacion.enviadaA,
      asunto,
      texto,
      adjunto: { nombre: nombreArchivo(datos.numero), datos: await generarPdf(datos) },
    });
  } catch (error) {
    if (opciones.ultimoIntento) {
      await bd.quote.update({ where: { id: cotizacionId }, data: { envioEstado: 'FALLIDA' } });
    }
    throw error;
  }
  await bd.quote.update({
    where: { id: cotizacionId },
    data: { envioEstado: 'ENVIADA', enviadaAt: (opciones.ahora ?? (() => new Date()))() },
  });
  return 'ENVIADA';
}

/** El enviador SMTP: remitente fijo y respuestas a comercial (el remitente no se lee). */
export function enviadorSmtp(
  transporte: { sendMail(mensaje: object): Promise<unknown> },
  remitente: string,
): EnviadorCotizacion {
  return {
    async enviar({ para, asunto, texto, adjunto }) {
      await transporte.sendMail({
        from: remitente,
        to: para,
        replyTo: CORREO_COMERCIAL,
        subject: asunto,
        text: texto,
        attachments: [
          { filename: adjunto.nombre, content: adjunto.datos, contentType: 'application/pdf' },
        ],
      });
    },
  };
}

const esquemaTrabajo = z.object({ cotizacionId: z.uuid() });

/** Como en la importación: crea la cola que falta y pone al día la que ya existe. */
async function asegurarCola(boss: PgBoss) {
  if (await boss.getQueue(COLA_ENVIAR_COTIZACION)) {
    await boss.updateQueue(COLA_ENVIAR_COTIZACION, OPCIONES_COLA_COTIZACION);
  } else {
    await boss.createQueue(COLA_ENVIAR_COTIZACION, OPCIONES_COLA_COTIZACION);
  }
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
            ultimoIntento: job.retryCount >= OPCIONES_COLA_COTIZACION.retryLimit,
          });
          log(`[correos] cotización ${id}: ${resultado}.`);
        } catch (error) {
          log(
            `[correos] cotización ${id}: falló el intento ${job.retryCount + 1} (${tipo(error)}).`,
          );
          throw error;
        }
      }
    },
  );
}

/** Solo el tipo y el código: el mensaje del SMTP puede traer el correo del destinatario. */
function tipo(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const codigo = (error as { code?: unknown }).code;
  return typeof codigo === 'string' ? `${error.name} ${codigo}` : error.name;
}
