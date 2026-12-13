/**
 * El carrito y la cotización del cliente (tarea 6.3, ADR-023). La web solo muestra lo que
 * devuelve la API: los precios y los totales salen de la lista de la sesión en el servidor
 * (CLAUDE.md regla 4); aquí no se calcula ningún valor.
 */
import {
  type CarritoCliente,
  type CotizacionCreada,
  type LineaCarritoCliente,
  MAX_UNIDADES_LINEA,
  type MotivoConfirmacion,
} from '@interoffice/shared';
import { pedirApi, rutaApi } from './api';

export function leerCarrito(senal?: AbortSignal): Promise<CarritoCliente> {
  return pedirApi<CarritoCliente>('carrito', senal ? { senal } : {});
}

/** Deja `cantidad` unidades de un producto o paquete; con 0 lo quita. */
export function fijarLinea(
  linea: { tipo: 'producto' | 'paquete'; id: string },
  cantidad: number,
): Promise<CarritoCliente> {
  const unidades = Math.min(Math.max(Math.trunc(cantidad), 0), MAX_UNIDADES_LINEA);
  return pedirApi<CarritoCliente>('carrito', {
    metodo: 'PUT',
    cuerpo: {
      [linea.tipo === 'producto' ? 'productoId' : 'paqueteId']: linea.id,
      cantidad: unidades,
    },
  });
}

/**
 * Pide la cotización. `correo` solo en una sesión sin el código del correo: con él, la API la
 * envía al correo registrado y rechaza otro.
 */
export function pedirCotizacion(pedido: {
  correo?: string;
  conversacionId?: string | null;
}): Promise<CotizacionCreada> {
  return pedirApi<CotizacionCreada>('cotizaciones', {
    cuerpo: {
      ...(pedido.correo ? { correo: pedido.correo.trim() } : {}),
      ...(pedido.conversacionId ? { conversacionId: pedido.conversacionId } : {}),
    },
  });
}

/** El enlace de descarga del PDF (solo lo abre la sesión que pidió la cotización). */
export function rutaPdf(id: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Id de cotización inválido');
  return rutaApi(`cotizaciones/${id}/pdf`);
}

/** Cuántas unidades hay en el carrito (para la insignia del botón). */
export function unidades(carrito: CarritoCliente | null): number {
  return carrito ? carrito.lineas.reduce((suma, l) => suma + l.cantidad, 0) : 0;
}

/** Las unidades de cada producto o paquete del carrito, por su id. */
export function cantidadesDe(carrito: CarritoCliente | null): Record<string, number> {
  const salida: Record<string, number> = {};
  for (const l of carrito?.lineas ?? []) salida[l.id] = l.cantidad;
  return salida;
}

/** La línea impide enviar: agotada, próximamente o sin precio en la lista. */
export function bloquea(linea: LineaCarritoCliente): boolean {
  return (
    linea.precioSinIva === null || linea.motivo === 'AGOTADO' || linea.motivo === 'PROXIMAMENTE'
  );
}

/** Lo que se dice de una línea marcada, sin decir cuánto stock hay (context/12 B45). */
const MOTIVOS: Record<MotivoConfirmacion, string> = {
  SOBRE_STOCK: 'Comercial confirma la cantidad disponible.',
  AGOTADO: 'Agotado. Quítelo para enviar la cotización.',
  PROXIMAMENTE: 'Próximamente. Quítelo para enviar la cotización.',
};

export function textoLinea(linea: LineaCarritoCliente): string | null {
  if (linea.precioSinIva === null) {
    return 'Sin precio en su lista. Quítelo para enviar la cotización y consúltelo con comercial.';
  }
  return linea.motivo ? MOTIVOS[linea.motivo] : null;
}
