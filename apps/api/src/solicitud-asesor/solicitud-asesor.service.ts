import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ClientePrisma, Prisma } from '@interoffice/db';
import {
  COLA_SOLICITUD_ASESOR,
  enmascararCorreo,
  type LineaCarritoCliente,
  type ProductoSolicitud,
  type SolicitudAsesorCreada,
  type TrabajoSolicitudAsesor,
} from '@interoffice/shared';
import { ENCOLADOR, type Encolador } from '../cola/cola.js';
import { ErrorApi } from '../comun/error-api.js';
import { PRISMA } from '../configuracion.js';
import { CotizacionesService } from '../cotizaciones/cotizaciones.service.js';
import type { SesionValidada } from '../sesion-cliente/sesion-cliente.service.js';

/** Las líneas de la cotización que se comparan con las del carrito. */
interface LineaCotizada {
  productId: string | null;
  bundleId: string | null;
  cantidad: number;
}

/**
 * Lo que el cliente eligió y no va en su última cotización. Si la cotización trae justo lo del
 * carrito, nada: el carrito se conserva después de cotizar y repetirlo confundiría al asesor. Si
 * cambió algo, va el carrito entero, que es lo que el cliente quiere ahora.
 */
export function productosSinCotizar(
  carrito: readonly Pick<
    LineaCarritoCliente,
    'id' | 'referencia' | 'nombre' | 'codigo' | 'cantidad'
  >[],
  cotizadas: readonly LineaCotizada[],
): ProductoSolicitud[] {
  const enCotizacion = new Map(cotizadas.map((l) => [l.productId ?? l.bundleId, l.cantidad]));
  const igual =
    carrito.length === cotizadas.length &&
    carrito.every((l) => enCotizacion.get(l.id) === l.cantidad);
  if (igual) return [];
  return carrito.map(({ referencia, nombre, codigo, cantidad }) => ({
    referencia: referencia || nombre,
    codigo,
    cantidad,
  }));
}

/**
 * «Contactar asesor» (ADR-050): guarda la solicitud con el comentario, la última cotización de la
 * visita y los productos sin cotizar, y encola el correo a los asesores. A quién le llega lo lee
 * el worker de Configuración al enviarlo.
 */
@Injectable()
export class SolicitudAsesorService {
  private readonly registro = new Logger(SolicitudAsesorService.name);

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(CotizacionesService) private readonly cotizaciones: CotizacionesService,
    @Inject(ENCOLADOR) private readonly cola: Encolador,
  ) {}

  async crear(sesion: SesionValidada, comentario: string | null): Promise<SolicitudAsesorCreada> {
    const [cliente, cotizacion, carrito] = await Promise.all([
      this.bd.client.findUniqueOrThrow({
        where: { id: sesion.clienteVerificadoId },
        select: { email: true },
      }),
      // Solo la de esta visita (decisión del usuario): la sesión, no el cliente.
      this.bd.quote.findFirst({
        where: { sessionId: sesion.id },
        orderBy: { numero: 'desc' },
        select: {
          id: true,
          numero: true,
          items: { select: { productId: true, bundleId: true, cantidad: true } },
        },
      }),
      this.cotizaciones.carrito(sesion),
    ]);
    const productos = productosSinCotizar(carrito.lineas, cotizacion?.items ?? []);
    const { id } = await this.bd.solicitudAsesor.create({
      data: {
        clientId: sesion.clienteVerificadoId,
        sessionId: sesion.id,
        quoteId: cotizacion?.id ?? null,
        comentario,
        productos: productos as unknown as Prisma.InputJsonArray,
      },
      select: { id: true },
    });
    const trabajo: TrabajoSolicitudAsesor = { solicitudId: id };
    try {
      await this.cola.enviar(COLA_SOLICITUD_ASESOR, trabajo);
    } catch (error) {
      // Solo el tipo: el mensaje de la conexión podría traer el host o la URL.
      const tipo = error instanceof Error ? error.name : typeof error;
      this.registro.error(`No se pudo encolar la solicitud de asesor ${id} (${tipo}).`);
      // Sin la fila, un trabajo que la cola tomó tarde no envía nada: el cliente ya vio el error.
      await this.bd.solicitudAsesor.deleteMany({ where: { id } });
      throw new ErrorApi(
        503,
        'solicitud_no_enviada',
        'No pudimos enviar su solicitud. Intente de nuevo, o llame o escriba a comercial.',
      );
    }
    this.registro.log(`Solicitud de asesor ${id} (sesión ${sesion.id}) creada`);
    return { correo: enmascararCorreo(cliente.email), cotizacion: cotizacion?.numero ?? null };
  }
}
