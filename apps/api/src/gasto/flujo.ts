import type { FastifyReply, FastifyRequest } from 'fastify';
import type { OpcionesGasto } from './gasto.service.js';

/** Si el navegador no lee y esto se acumula sin enviar, el flujo se cierra. */
const TOPE_PENDIENTE_BYTES = 256 * 1024;

/** Cuántos flujos hay abiertos, por sesión y en total (el tablero no debe agotar el pool). */
export class CupoFlujos {
  private readonly porSesion = new Map<string, number>();
  private total = 0;

  constructor(private readonly opciones: Pick<OpcionesGasto, 'maxPorSesion' | 'maxTotal'>) {}

  tomar(sesionId: string): boolean {
    const deLaSesion = this.porSesion.get(sesionId) ?? 0;
    if (deLaSesion >= this.opciones.maxPorSesion || this.total >= this.opciones.maxTotal) {
      return false;
    }
    this.porSesion.set(sesionId, deLaSesion + 1);
    this.total++;
    return true;
  }

  soltar(sesionId: string): void {
    const deLaSesion = (this.porSesion.get(sesionId) ?? 1) - 1;
    if (deLaSesion > 0) this.porSesion.set(sesionId, deLaSesion);
    else this.porSesion.delete(sesionId);
    this.total = Math.max(0, this.total - 1);
  }

  get abiertos(): number {
    return this.total;
  }
}

/** Un evento SSE. `datos` va en una sola línea (JSON sin saltos). */
export function eventoSse(nombre: string, datos: unknown): string {
  return `event: ${nombre}\ndata: ${JSON.stringify(datos)}\n\n`;
}

/** Por qué se cerró el flujo, para el panel: `renovar` (abre otro), `sesion` o `error`. */
export type MotivoFin = 'renovar' | 'sesion' | 'error';

export interface FuentesFlujo {
  /** ¿La sesión sigue vigente? Sin contarla como actividad. */
  sesionVigente: () => Promise<boolean>;
  firma: () => Promise<string>;
  /** El resumen que corresponde a esa firma. */
  resumen: (firma: string) => Promise<unknown>;
  /** Se llama una vez, al cerrar, para soltar el cupo. */
  alCerrar: () => void;
}

/**
 * Atiende un flujo SSE del tablero de gasto: revisa la sesión y la firma del gasto cada
 * `intervaloMs`, manda el resumen cuando cambia (o cada `refrescoMs`) y un comentario de latido.
 * Se cierra a los `duracionMaxMs`, si la sesión deja de servir o si falla una consulta. Toma la
 * respuesta de Fastify (`hijack`): las cabeceras de seguridad que ya puso la API se copian.
 */
export function atenderFlujo(
  peticion: FastifyRequest,
  respuesta: FastifyReply,
  fuentes: FuentesFlujo,
  opciones: OpcionesGasto,
): void {
  respuesta.hijack();
  const salida = respuesta.raw;
  const abierto = Date.now();
  let cerrado = false;
  /** El próximo ciclo y el cierre para renovar (puede cerrarse antes de programarlos). */
  const reloj: { siguiente?: NodeJS.Timeout; limite?: NodeJS.Timeout } = {};
  let firma = '';
  let ultimoResumen = 0;
  let ultimoEnvio = Date.now();
  /** Desde cuándo el navegador no recibe lo que se le manda (`write` devolvió false). */
  let atascadoDesde: number | null = null;

  /**
   * Cierra el flujo y suelta el cupo, una sola vez. Con `fin`, avisa al panel por qué; sin él
   * (el navegador ya cortó) o si la conexión está atascada, la destruye sin escribir más.
   */
  const terminar = (motivo?: MotivoFin | 'atascado') => {
    if (cerrado) return;
    cerrado = true;
    clearTimeout(reloj.siguiente);
    clearTimeout(reloj.limite);
    fuentes.alCerrar();
    if (motivo === 'atascado') salida.destroy();
    else if (motivo && !salida.destroyed && salida.writable) {
      salida.end(eventoSse('fin', { motivo }));
    } else salida.end();
    peticion.log.info(
      {
        metodo: peticion.method,
        ruta: peticion.routeOptions.url,
        motivo: motivo ?? 'cliente',
        ms: Date.now() - abierto,
      },
      'Flujo del tablero de gasto cerrado',
    );
  };
  // Primero el aviso de cierre: si el navegador ya cortó, se suelta el cupo de una vez.
  salida.on('close', () => terminar());
  if (salida.destroyed || peticion.raw.destroyed) {
    terminar();
    return;
  }
  try {
    const ya = Object.entries(respuesta.getHeaders()).filter(
      (par): par is [string, string | number | string[]] => par[1] !== undefined,
    );
    salida.writeHead(200, {
      ...Object.fromEntries(ya),
      'content-type': 'text/event-stream; charset=utf-8',
      // `no-transform`: ningún proxy lo comprime. Comprimido, el proxy de desarrollo de Next (y
      // Cloudflare) lo retienen hasta llenar su búfer y los eventos no llegan.
      'cache-control': 'no-store, no-transform',
      // Caddy y otros proxies no deben guardar el flujo en búfer.
      'x-accel-buffering': 'no',
    });
    // El navegador reintenta a los 5 s si la conexión se cae.
    salida.write('retry: 5000\n\n');
  } catch (error) {
    peticion.log.error({ err: error }, 'No se pudo abrir el flujo del tablero de gasto');
    terminar('atascado');
    return;
  }
  reloj.limite = setTimeout(() => terminar('renovar'), opciones.duracionMaxMs);
  salida.on('drain', () => {
    atascadoDesde = null;
  });

  const escribir = (texto: string) => {
    if (cerrado) return;
    if (salida.writableLength > TOPE_PENDIENTE_BYTES) {
      terminar('atascado');
      return;
    }
    if (!salida.write(texto)) atascadoDesde ??= Date.now();
    ultimoEnvio = Date.now();
  };

  const ciclo = async () => {
    try {
      if (salida.destroyed || !salida.writable) {
        terminar();
        return;
      }
      // Si el navegador no lee hace más de tres latidos, la conexión está muerta o es abusiva.
      if (atascadoDesde !== null && Date.now() - atascadoDesde > 3 * opciones.latidoMs) {
        terminar('atascado');
        return;
      }
      if (!(await fuentes.sesionVigente())) {
        terminar('sesion');
        return;
      }
      if (cerrado) return;
      const nueva = await fuentes.firma();
      if (cerrado) return;
      const ahora = Date.now();
      if (nueva !== firma || ahora - ultimoResumen >= opciones.refrescoMs) {
        const resumen = await fuentes.resumen(nueva);
        if (cerrado) return;
        firma = nueva;
        ultimoResumen = ahora;
        escribir(eventoSse('resumen', resumen));
      } else if (ahora - ultimoEnvio >= opciones.latidoMs) {
        escribir(': latido\n\n');
      }
    } catch (error) {
      peticion.log.error({ err: error }, 'Falló el flujo del tablero de gasto');
      terminar('error');
      return;
    }
    if (!cerrado) reloj.siguiente = setTimeout(() => void ciclo(), opciones.intervaloMs);
  };
  void ciclo();
}
