import { Inject, Injectable } from '@nestjs/common';
import type { ClientePrisma } from '@interoffice/db';
import { PRISMA } from '../configuracion.js';

/** Cuántos hay de cada cosa, para el menú lateral del panel (docs/11, etapa 1). */
export interface ConteosMenu {
  productos: number;
  listas: number;
  clientes: number;
  importaciones: number;
  /** Solo las propuestas de mejora que esperan revisión. */
  propuestasPendientes: number;
  conversaciones: number;
  cotizaciones: number;
  retroalimentacion: number;
}

/**
 * Los totales que muestra el menú del panel junto a cada sección, sin filtros: los mismos que
 * dicen sus listados («Mostrando N de M»). Solo cuenta filas; no lee datos personales.
 */
@Injectable()
export class PanelService {
  constructor(@Inject(PRISMA) private readonly bd: ClientePrisma) {}

  async conteos(): Promise<ConteosMenu> {
    const [
      productos,
      listas,
      clientes,
      importaciones,
      propuestasPendientes,
      conversaciones,
      cotizaciones,
      retroalimentacion,
    ] = await Promise.all([
      this.bd.product.count(),
      this.bd.priceList.count(),
      this.bd.client.count(),
      this.bd.importJob.count(),
      this.bd.improvementProposal.count({ where: { estado: 'PENDIENTE' } }),
      this.bd.conversation.count(),
      this.bd.quote.count(),
      this.bd.feedback.count(),
    ]);
    return {
      productos,
      listas,
      clientes,
      importaciones,
      propuestasPendientes,
      conversaciones,
      cotizaciones,
      retroalimentacion,
    };
  }
}
