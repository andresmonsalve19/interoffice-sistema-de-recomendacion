import { Inject, Injectable } from '@nestjs/common';
import type { ClientePrisma } from '@interoffice/db';
import { diaEnColombia } from '../comun/fecha-colombia.js';
import { PRISMA, RELOJ, type Reloj } from '../configuracion.js';
import { CotizacionesService } from '../cotizaciones/cotizaciones.service.js';
import type { SesionValidada } from '../sesion-cliente/sesion-cliente.service.js';

/**
 * Datos que la web manda para el tablero del Inicio (docs/11 etapa 8, ADR-043): las visitas a la
 * entrada y el clic en «Hablar con un asesor». Los cambios del carrito, las búsquedas sin
 * resultado y las recomendaciones se guardan donde pasan (el carrito, la búsqueda y el chat).
 */
@Injectable()
export class DatosTableroService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(CotizacionesService) private readonly cotizaciones: CotizacionesService,
  ) {}

  /** Una visita más del día en Colombia: un contador, sin IP, cookie ni nada de quién entró. */
  async visita(): Promise<void> {
    const dia = new Date(`${diaEnColombia(new Date(this.reloj()))}T00:00:00Z`);
    await this.bd.$executeRaw`
      INSERT INTO "DailyVisit" ("dia", "visitas") VALUES (${dia}::date, 1)
      ON CONFLICT ("dia") DO UPDATE SET "visitas" = "DailyVisit"."visitas" + 1`;
  }

  /**
   * El clic en «Hablar con un asesor», con el valor del carrito sin IVA de la lista de la sesión
   * (nunca uno que mande la web) y la conversación más reciente de la sesión.
   */
  async contacto(sesion: SesionValidada): Promise<void> {
    const carrito = await this.cotizaciones.carrito(sesion);
    const conversacion = await this.bd.conversation.findFirst({
      where: { clientSessionId: sesion.id },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    });
    await this.bd.contactClick.create({
      data: {
        clientId: sesion.clienteVerificadoId,
        conversationId: conversacion?.id ?? null,
        valorCarrito: carrito.totales.subtotal,
        lineasCarrito: carrito.lineas.length,
      },
    });
  }
}
