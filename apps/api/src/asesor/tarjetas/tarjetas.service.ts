import { Inject, Injectable } from '@nestjs/common';
import type { ClientePrisma, Prisma } from '@interoffice/db';
import { quitarInvisibles, type TarjetaProducto } from '@interoffice/shared';
import { PRISMA, RELOJ, type Reloj } from '../../configuracion.js';
import { PreciosClienteService } from '../../precios/precios-cliente.service.js';
import type { SesionValidada } from '../../sesion-cliente/sesion-cliente.service.js';
import {
  estadoDePaquete,
  leerAtributos,
  PAQUETE_VIGENTE,
} from '../herramientas/catalogo-asesor.service.js';
import { fechaVisible } from '../herramientas/texto.js';

/** Características por tarjeta: las que caben en la comparación sin volverla un catálogo. */
export const CARACTERISTICAS_POR_TARJETA = 8;

const SELECCION = {
  id: true,
  codigo: true,
  referencia: true,
  nombre: true,
  estado: true,
  disponibleDesde: true,
  atributos: true,
  categoria: { select: { nombre: true } },
  imagenes: {
    select: { path: true, alt: true },
    orderBy: [{ orden: 'asc' }, { id: 'asc' }],
    take: 1,
  },
} satisfies Prisma.ProductSelect;

type Fila = Prisma.ProductGetPayload<{ select: typeof SELECCION }>;

const texto = (valor: string) => quitarInvisibles(valor).trim();

/** Lo que se dice de un producto en su tarjeta, sin el precio. */
function deProducto(fila: Fila, ahora: Date): Omit<TarjetaProducto, 'precioSinIva'> {
  const atributos = leerAtributos(fila.atributos);
  const imagen = fila.imagenes[0];
  return {
    id: fila.id,
    tipo: 'producto',
    referencia: texto(fila.referencia),
    nombre: texto(fila.nombre),
    codigo: fila.codigo === null ? null : texto(fila.codigo),
    categoria: texto(fila.categoria.nombre),
    estado: fila.estado,
    disponibleDesde: fechaVisible(fila.estado, fila.disponibleDesde, ahora),
    caracteristicas: atributos.caracteristicas.slice(0, CARACTERISTICAS_POR_TARJETA).map(texto),
    mecanismo: atributos.mecanismo === null ? null : texto(atributos.mecanismo),
    brazo: atributos.brazo === null ? null : texto(atributos.brazo),
    imagen: imagen ? { ruta: texto(imagen.path), alt: texto(imagen.alt) } : null,
    items: [],
  };
}

/**
 * Las tarjetas de la web del cliente (tarea 6.2, ADR-022): los productos y paquetes que el
 * asesor recomendó, con el precio de la lista de la sesión. El precio sale de
 * `PreciosClienteService`, que solo conoce la lista de la sesión validada (CLAUDE.md regla 4).
 */
@Injectable()
export class TarjetasService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(PreciosClienteService) private readonly precios: PreciosClienteService,
  ) {}

  /**
   * En el orden pedido y sin repetir. Un id que no existe, de algo inactivo o de un paquete
   * con un producto inactivo no aparece (como en los precios).
   */
  async paraSesion(sesion: SesionValidada, ids: readonly string[]): Promise<TarjetaProducto[]> {
    const unicos = [...new Set(ids)];
    const ahora = new Date(this.reloj());
    const [productos, paquetes, precios] = await Promise.all([
      this.bd.product.findMany({
        where: { id: { in: unicos }, activo: true },
        select: SELECCION,
      }),
      this.bd.productBundle.findMany({
        where: { id: { in: unicos }, ...PAQUETE_VIGENTE },
        select: {
          id: true,
          nombre: true,
          items: {
            select: { producto: { select: SELECCION } },
            orderBy: [{ orden: 'asc' }, { productId: 'asc' }],
          },
        },
      }),
      this.precios.paraSesion(sesion, unicos),
    ]);
    const precioDe = new Map(precios.map((p) => [p.id, p.precioSinIva]));
    const tarjetas = new Map<string, TarjetaProducto>();
    for (const fila of productos) {
      tarjetas.set(fila.id, {
        ...deProducto(fila, ahora),
        precioSinIva: precioDe.get(fila.id) ?? null,
      });
    }
    for (const paquete of paquetes) {
      const items = paquete.items.map((i) => i.producto);
      const primero = deProducto(items[0] as Fila, ahora);
      tarjetas.set(paquete.id, {
        ...primero,
        id: paquete.id,
        tipo: 'paquete',
        referencia: items.map((i) => texto(i.referencia)).join(' + '),
        nombre: texto(paquete.nombre),
        codigo: null,
        ...estadoDePaquete(items, ahora),
        caracteristicas: [],
        mecanismo: null,
        brazo: null,
        items: items.map((i) => ({
          id: i.id,
          referencia: texto(i.referencia),
          nombre: texto(i.nombre),
        })),
        precioSinIva: precioDe.get(paquete.id) ?? null,
      });
    }
    return unicos.flatMap((id) => tarjetas.get(id) ?? []);
  }
}
