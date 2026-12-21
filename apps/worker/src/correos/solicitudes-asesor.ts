/**
 * «Contactar asesor» (ADR-050): el correo que les avisa a los asesores que un cliente pide que lo
 * contacten. La API guarda la solicitud y encola su id; aquí se arma con lo guardado, con el PDF
 * de la cotización de la visita si la hay, y se envía a los destinatarios de Configuración (sin
 * ninguno en «Para», al correo de comercial). La respuesta le llega al cliente.
 */
import {
  cargarCotizacion,
  documentoVisible,
  generarPdf,
  nombreArchivo,
} from '@interoffice/cotizacion';
import type { ClientePrisma } from '@interoffice/db';
import {
  COLA_SOLICITUD_ASESOR,
  contarDestinos,
  type DestinosCorreo,
  numeroVisible,
  OPCIONES_COLA_SOLICITUD_ASESOR,
  type ProductoSolicitud,
  quitarInvisibles,
  rellenarCorreo,
  repartirDestinos,
  type TextoCorreo,
  type TrabajoSolicitudAsesor,
} from '@interoffice/shared';
import { reportarError } from '@interoffice/shared/errores-remotos';
import type { PgBoss } from 'pg-boss';
import { z } from 'zod';
import { leerAjustes, leerCorreo, leerDestinos } from '../ajustes.js';
import { encabezadosDe } from './cotizaciones.js';
import { conRegistro, type RegistrarCorreo, sinRegistro } from './registro.js';

export interface MensajeSolicitud {
  destinos: DestinosCorreo;
  /** El correo del cliente: quien responde le escribe a él. */
  responderA: string;
  asunto: string;
  texto: string;
  adjunto: { nombre: string; datos: Buffer } | null;
}

export interface EnviadorSolicitudes {
  enviar(mensaje: MensajeSolicitud): Promise<void>;
}

export interface DatosSolicitud {
  cliente: string;
  documento: string;
  correo: string;
  comentario: string | null;
  cotizacion: number | null;
  productos: ProductoSolicitud[];
}

/**
 * El asunto y el texto. Lo que escribió el cliente va citado renglón por renglón (`> `): así nadie
 * hace pasar su comentario por el texto del sistema.
 */
export function redactarSolicitud(
  plantilla: TextoCorreo,
  datos: DatosSolicitud,
): { asunto: string; texto: string } {
  const comentario = datos.comentario?.trim();
  const valores = {
    cliente: datos.cliente,
    documento: datos.documento,
    correo_cliente: datos.correo,
    comentario: comentario
      ? [
          'Comentario del cliente:',
          ...quitarInvisibles(comentario)
            .split('\n')
            .map((renglon) => `> ${renglon}`),
        ].join('\n')
      : 'El cliente no dejó un comentario.',
    cotizacion:
      datos.cotizacion === null
        ? ''
        : `Va adjunta la cotización N.º ${numeroVisible(datos.cotizacion)} que pidió en esta visita.`,
    productos:
      datos.productos.length === 0
        ? ''
        : [
            // Con cotización, la lista es todo su carrito, que cambió después de pedirla.
            datos.cotizacion === null
              ? 'Productos que eligió y no ha enviado en una cotización:'
              : 'Después de esa cotización cambió su selección. Ahora tiene:',
            ...datos.productos.map(
              (p) => `- ${p.cantidad} × ${p.referencia}${p.codigo ? ` (código ${p.codigo})` : ''}`,
            ),
          ].join('\n'),
  };
  return {
    asunto: rellenarCorreo(plantilla.asuntos[0] ?? '', valores),
    texto: rellenarCorreo(plantilla.cuerpo, valores),
  };
}

const esquemaProductos = z.array(
  z.object({
    referencia: z.string(),
    codigo: z.string().nullable(),
    cantidad: z.number().int().positive(),
  }),
);

export type ResultadoSolicitud = 'ENVIADA' | 'SIN_MARCA' | 'YA_ENVIADA' | 'NO_EXISTE';

/**
 * Envía la solicitud si aún no salió. Como la cotización: un fallo antes de enviar lanza (pg-boss
 * reintenta) y en el último intento la deja `FALLIDA`; si ya salió y falla la marca, no lanza,
 * porque un reintento la enviaría otra vez.
 */
export async function enviarSolicitud(
  bd: ClientePrisma,
  enviador: EnviadorSolicitudes,
  id: string,
  { ultimoIntento, ahora = () => new Date() }: { ultimoIntento: boolean; ahora?: () => Date },
): Promise<ResultadoSolicitud> {
  try {
    const solicitud = await bd.solicitudAsesor.findUnique({
      where: { id },
      select: {
        envioEstado: true,
        comentario: true,
        productos: true,
        quoteId: true,
        cliente: {
          select: { nombre: true, tipoDoc: true, documento: true, dv: true, email: true },
        },
      },
    });
    if (!solicitud) return 'NO_EXISTE';
    if (solicitud.envioEstado === 'ENVIADA') return 'YA_ENVIADA';
    const { cliente } = solicitud;
    const [plantilla, agregados, empresa, cotizacion] = await Promise.all([
      leerCorreo(bd, 'solicitud_asesor'),
      leerDestinos(bd, 'solicitud_asesor'),
      leerAjustes(bd, 'empresa'),
      solicitud.quoteId ? cargarCotizacion(bd, solicitud.quoteId) : null,
    ]);
    const productos = esquemaProductos.safeParse(solicitud.productos);
    await enviador.enviar({
      // Sin asesores en «Para», a comercial (decisión del usuario): ninguna solicitud se pierde.
      destinos: repartirDestinos(
        agregados.para.length === 0 ? [empresa.correoComercial] : [],
        agregados,
      ),
      responderA: cliente.email,
      ...redactarSolicitud(plantilla, {
        cliente: cliente.nombre,
        documento: documentoVisible(cliente.tipoDoc, cliente.documento, cliente.dv),
        correo: cliente.email,
        comentario: solicitud.comentario,
        cotizacion: cotizacion?.numero ?? null,
        productos: productos.success ? productos.data : [],
      }),
      adjunto: cotizacion
        ? { nombre: nombreArchivo(cotizacion.numero), datos: await generarPdf(cotizacion) }
        : null,
    });
  } catch (error) {
    if (ultimoIntento) {
      await bd.solicitudAsesor
        .updateMany({
          where: { id, envioEstado: { not: 'ENVIADA' } },
          data: { envioEstado: 'FALLIDA' },
        })
        .catch(() => undefined);
    }
    throw error;
  }
  return bd.solicitudAsesor
    .updateMany({ where: { id }, data: { envioEstado: 'ENVIADA', enviadaAt: ahora() } })
    .then(() => 'ENVIADA' as const)
    .catch(() => 'SIN_MARCA' as const);
}

/** El enviador SMTP: remitente fijo, y las respuestas al cliente. */
export function enviadorSolicitudesSmtp(
  transporte: { sendMail(mensaje: object): Promise<unknown> },
  remitente: string,
  registrar: RegistrarCorreo = sinRegistro,
): EnviadorSolicitudes {
  return {
    async enviar({ destinos, responderA, asunto, texto, adjunto }) {
      await conRegistro(registrar, 'SOLICITUD_ASESOR', contarDestinos(destinos), () =>
        transporte.sendMail({
          from: remitente,
          ...encabezadosDe(destinos),
          replyTo: responderA,
          subject: asunto,
          text: texto,
          ...(adjunto
            ? {
                attachments: [
                  {
                    filename: adjunto.nombre,
                    content: adjunto.datos,
                    contentType: 'application/pdf',
                  },
                ],
              }
            : {}),
        }),
      );
    },
  };
}

const esquemaTrabajo = z.object({ solicitudId: z.uuid() });

/** Como en cotizaciones.ts: dos procesos que arrancan a la vez no fallan al crear la cola. */
async function asegurarCola(boss: PgBoss) {
  if (!(await boss.getQueue(COLA_SOLICITUD_ASESOR))) {
    const creada = await boss
      .createQueue(COLA_SOLICITUD_ASESOR, OPCIONES_COLA_SOLICITUD_ASESOR)
      .then(() => true)
      .catch(async (error: unknown) => {
        if (!(await boss.getQueue(COLA_SOLICITUD_ASESOR))) throw error;
        return false;
      });
    if (creada) return;
  }
  await boss.updateQueue(COLA_SOLICITUD_ASESOR, OPCIONES_COLA_SOLICITUD_ASESOR);
}

/** Escucha la cola. `log` no recibe datos del cliente: solo ids internos y el tipo de error. */
export async function iniciarColaSolicitudes(
  boss: PgBoss,
  bd: ClientePrisma,
  enviador: EnviadorSolicitudes,
  log: (texto: string) => void,
) {
  await asegurarCola(boss);
  await boss.work<TrabajoSolicitudAsesor>(
    COLA_SOLICITUD_ASESOR,
    { localConcurrency: 1 },
    async (jobs) => {
      for (const job of jobs) {
        const datos = esquemaTrabajo.safeParse(job.data);
        if (!datos.success) {
          log(`[correos] trabajo de solicitud de asesor inválido (${job.id}).`);
          continue;
        }
        const id = datos.data.solicitudId;
        const ultimoIntento = job.retryCount >= OPCIONES_COLA_SOLICITUD_ASESOR.retryLimit;
        try {
          const resultado = await enviarSolicitud(bd, enviador, id, { ultimoIntento });
          log(`[correos] solicitud de asesor ${id}: ${resultado}.`);
        } catch (error) {
          log(
            `[correos] solicitud de asesor ${id}: falló el intento ${job.retryCount + 1} (${nombreError(error)}).`,
          );
          if (ultimoIntento) reportarError(error, { cola: COLA_SOLICITUD_ASESOR });
          throw error;
        }
      }
    },
  );
}

/** Solo el tipo y el código: el mensaje del SMTP puede traer el correo del destinatario. */
function nombreError(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const codigo = (error as { code?: unknown }).code;
  return typeof codigo === 'string' ? `${error.name} ${codigo}` : error.name;
}
