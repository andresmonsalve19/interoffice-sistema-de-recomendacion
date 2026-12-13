import { Inject, Injectable } from '@nestjs/common';
import type { ClientePrisma } from '@interoffice/db';
import { PRISMA } from '../configuracion.js';
import type { SesionValidada } from '../sesion-cliente/sesion-cliente.service.js';

/** El precio de un producto o paquete en la lista de la sesión. */
export interface PrecioParaCliente {
  id: string;
  tipo: 'producto' | 'paquete';
  /** COP sin IVA, o `null` si la lista no tiene precio para él (la web ofrece el contacto). */
  precioSinIva: number | null;
}

/**
 * Precios para el cliente (tarea 3.7; la herramienta `precio_para_cliente` de docs/04 §4). La
 * lista sale solo de la sesión validada: el método no recibe otra, así que ni la web ni el
 * modelo pueden elegirla (CLAUDE.md regla 4).
 */
@Injectable()
export class PreciosClienteService {
  constructor(@Inject(PRISMA) private readonly bd: ClientePrisma) {}

  /**
   * Los productos activos y los paquetes con productos, todos activos, en el orden pedido y sin
   * repetir. Un id que no existe, de algo inactivo o de un paquete vacío no aparece. La lista se
   * lee aparte de la validación de la sesión: si el admin la cambia justo entre las dos, esta
   * respuesta sale con la anterior (ADR-011). La cotización lee dentro de su transacción, con la
   * sesión bloqueada: pasa `bd`. Las dos consultas van una tras otra, así una transacción no pide
   * más de una conexión.
   */
  async paraSesion(
    sesion: SesionValidada,
    ids: readonly string[],
    bd: Pick<ClientePrisma, 'product' | 'productBundle'> = this.bd,
  ): Promise<PrecioParaCliente[]> {
    const unicos = [...new Set(ids)];
    const precioDeLaLista = {
      where: { priceListId: sesion.priceListId },
      select: { precio: true },
    };
    const productos = await bd.product.findMany({
      where: { id: { in: unicos }, activo: true },
      select: { id: true, precios: precioDeLaLista },
    });
    const paquetes = await bd.productBundle.findMany({
      where: {
        id: { in: unicos },
        items: { some: {}, every: { producto: { activo: true } } },
      },
      select: { id: true, precios: precioDeLaLista },
    });
    const encontrados = new Map<string, PrecioParaCliente>();
    for (const [tipo, filas] of [
      ['producto', productos],
      ['paquete', paquetes],
    ] as const) {
      for (const fila of filas) {
        encontrados.set(fila.id, {
          id: fila.id,
          tipo,
          precioSinIva: fila.precios[0]?.precio ?? null,
        });
      }
    }
    return unicos.flatMap((id) => encontrados.get(id) ?? []);
  }
}
