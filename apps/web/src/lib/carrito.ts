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
  numeroVisible,
  valoresOriginales,
  type ValoresAjustes,
} from '@interoffice/shared';
import {
  ErrorApi,
  errorDeRespuesta,
  ESPERA_MAXIMA_MS,
  MENSAJE_SIN_CONEXION,
  pedirApi,
  rutaApi,
  SIN_CONEXION,
} from './api';
import { anotarActividad, respuestaCuentaComoUso } from './inactividad';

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
 * Suma una unidad en el servidor (no fija un total): si el asesor cambió la cantidad mientras
 * tanto, «Agregar» no la pisa.
 */
export function sumarUnidad(linea: { tipo: 'producto' | 'paquete'; id: string }) {
  return pedirApi<CarritoCliente>('carrito', {
    metodo: 'PUT',
    cuerpo: { [linea.tipo === 'producto' ? 'productoId' : 'paqueteId']: linea.id, sumar: 1 },
  });
}

/**
 * Pide la cotización. La API la envía al correo que el cliente tiene registrado (y una copia
 * oculta a comercial si el admin la configuró): aquí no se escribe ningún correo (ADR-023).
 */
export function pedirCotizacion(pedido: {
  conversacionId?: string | null;
}): Promise<CotizacionCreada> {
  return pedirApi<CotizacionCreada>('cotizaciones', {
    cuerpo: pedido.conversacionId ? { conversacionId: pedido.conversacionId } : {},
  });
}

/** El enlace de descarga del PDF (solo lo abre la sesión que pidió la cotización). */
export function rutaPdf(id: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error('Id de cotización inválido');
  }
  return rutaApi(`cotizaciones/${id}/pdf`);
}

/**
 * Descarga el PDF con `fetch`: si la API responde un error (sesión vencida, tope de descargas),
 * se lanza `ErrorApi` y la página lo muestra, en vez de que el navegador guarde un JSON con
 * nombre de PDF. Sin red o sin respuesta a tiempo, `sin_conexion`.
 */
export async function descargarPdf(id: string, numero: number): Promise<void> {
  let respuesta: Response;
  try {
    respuesta = await fetch(rutaPdf(id), {
      headers: { Accept: 'application/pdf' },
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(ESPERA_MAXIMA_MS),
    });
  } catch {
    throw new ErrorApi(0, SIN_CONEXION, MENSAJE_SIN_CONEXION);
  }
  if (respuestaCuentaComoUso(respuesta.status)) anotarActividad();
  if (!respuesta.ok) throw await errorDeRespuesta(respuesta);
  const url = URL.createObjectURL(await respuesta.blob());
  try {
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = `cotizacion-${numeroVisible(numero)}.pdf`;
    document.body.append(enlace);
    enlace.click();
    enlace.remove();
  } finally {
    // El navegador ya empezó a guardar el archivo: la URL se libera después.
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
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

/**
 * Lo que se dice de una línea marcada, sin decir cuánto stock hay (context/12 B45). La que pasa
 * del stock usa el texto de Configuración (ADR-042); las que bloquean dicen qué hacer.
 */
const MOTIVOS: Record<Exclude<MotivoConfirmacion, 'SOBRE_STOCK'>, string> = {
  AGOTADO: 'Agotado. Quítelo para enviar la cotización.',
  PROXIMAMENTE: 'Próximamente. Quítelo para enviar la cotización.',
};

export function textoLinea(
  linea: LineaCarritoCliente,
  textos: Pick<ValoresAjustes<'cotizacion'>, 'textoSobreStock'> = valoresOriginales('cotizacion'),
): string | null {
  if (linea.precioSinIva === null) {
    return 'Sin precio en su lista. Quítelo para enviar la cotización y consúltelo con comercial.';
  }
  if (!linea.motivo) return null;
  return linea.motivo === 'SOBRE_STOCK' ? textos.textoSobreStock : MOTIVOS[linea.motivo];
}
