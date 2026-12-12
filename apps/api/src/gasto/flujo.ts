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
  resumen: () => Promise<unknown>;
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

  const abierto = Date.now();
  let cerrado = false;
  let siguiente: NodeJS.Timeout | undefined;
  let firma = '';
  let ultimoResumen = 0;
  let ultimoEnvio = Date.now();

  const terminar = (motivo?: MotivoFin) => {
    if (cerrado) return;
    cerrado = true;
    clearTimeout(siguiente);
    clearTimeout(limite);
    fuentes.alCerrar();
    if (motivo && !salida.destroyed && salida.writable) salida.end(eventoSse('fin', { motivo }));
    else salida.end();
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
  const limite = setTimeout(() => terminar('renovar'), opciones.duracionMaxMs);
  salida.on('close', () => terminar());

  const escribir = (texto: string) => {
    if (salida.writableLength > TOPE_PENDIENTE_BYTES) {
      terminar('error');
      return;
    }
    salida.write(texto);
    ultimoEnvio = Date.now();
  };

  const ciclo = async () => {
    try {
      if (!(await fuentes.sesionVigente())) {
        terminar('sesion');
        return;
      }
      if (cerrado) return;
      const nueva = await fuentes.firma();
      const ahora = Date.now();
      if (nueva !== firma || ahora - ultimoResumen >= opciones.refrescoMs) {
        const resumen = await fuentes.resumen();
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
    if (!cerrado) siguiente = setTimeout(() => void ciclo(), opciones.intervaloMs);
  };
  void ciclo();
}
