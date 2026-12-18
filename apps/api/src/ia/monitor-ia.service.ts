import type { ProveedorIA } from '@interoffice/db';
import { COLA_MONITOR_IA, type ResultadoMonitorIa } from '@interoffice/shared';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ENCOLADOR, type Encolador } from '../cola/cola.js';
import { ENTORNO } from '../configuracion.js';
import type { Entorno } from '../entorno.js';
import { GatewayIaService, type ListaModelos } from './gateway.service.js';

/** Cada cuánto se revisa. En Kuma, el monitor Push espera unos 10 minutos (docs/05 §9). */
export const CADA_MS = 5 * 60_000;

const NOMBRE: Record<ProveedorIA, string> = {
  OPENAI: 'OpenAI',
  ANTHROPIC: 'Anthropic',
  GOOGLE: 'Google',
};

const MOTIVO: Record<Exclude<ListaModelos['estado'], 'ok'>, (nombre: string) => string> = {
  sin_clave: (nombre) => `No hay una clave activa de ${nombre}.`,
  clave_rechazada: (nombre) => `${nombre} rechazó la clave.`,
  no_disponible: (nombre) => `${nombre} no responde.`,
};

/**
 * «Chat con la IA» en Uptime Kuma (ADR-049). Cada 5 minutos revisa lo que el asesor necesita
 * para responder: su modelo y su prompt activo, que el tope de gasto no haya detenido la IA y
 * que el proveedor acepte la clave. Esto último con la lista de modelos del proveedor, que no
 * cobra y el gateway guarda 10 minutos (el panel la comparte): no gasta en cada revisión. Si el
 * principal falla pero el modelo de respaldo es de otro proveedor que sí responde, el chat
 * sigue: queda arriba, con el aviso.
 *
 * Lo revisa la API porque solo el gateway descifra las claves (docs/03 §20), pero no le habla a
 * Kuma: deja el resultado en la cola `monitoreo.ia` y el worker, el único en la red
 * `aviso-kuma`, se lo dice. Así la API, expuesta a internet, no comparte otra red con Caddy (con
 * dos, Caddy podría llegarle por la otra y la API perdería la IP de cada cliente).
 */
@Injectable()
export class MonitorIaService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly registro = new Logger(MonitorIaService.name);
  private reloj: NodeJS.Timeout | undefined;
  private readonly activo: boolean;
  /** Al apagar, una revisión en curso no encola: fallaría por la BD cerrada y diría «down». */
  private cerrando = false;
  /** Si la anterior no ha terminado (el proveedor tarda), esta vuelta se salta. */
  private enCurso = false;

  constructor(
    @Inject(GatewayIaService) private readonly gateway: GatewayIaService,
    @Inject(ENCOLADOR) private readonly encolador: Encolador,
    @Inject(ENTORNO) entorno: Entorno,
  ) {
    this.activo = entorno.MONITOR_IA === 'si';
  }

  onApplicationBootstrap(): void {
    if (!this.activo) return;
    void this.revisarYEncolar();
    this.reloj = setInterval(() => void this.revisarYEncolar(), CADA_MS);
    // No retiene el proceso al apagar.
    this.reloj.unref();
  }

  onModuleDestroy(): void {
    this.cerrando = true;
    clearInterval(this.reloj);
  }

  /** Revisa y deja el resultado para el worker. Nunca lanza: un error es «down» con su tipo. */
  async revisarYEncolar(): Promise<void> {
    if (!this.activo || this.cerrando || this.enCurso) return;
    this.enCurso = true;
    try {
      await this.revisarYEncolarUnaVez();
    } finally {
      this.enCurso = false;
    }
  }

  private async revisarYEncolarUnaVez(): Promise<void> {
    let resultado: ResultadoMonitorIa;
    try {
      resultado = await this.revisar();
    } catch (error) {
      // La BD no respondió, por ejemplo. Solo el tipo: el mensaje puede traer la URL.
      resultado = { estado: 'down', mensaje: `No se pudo revisar (${tipoDe(error)}).` };
    }
    if (this.cerrando) return;
    if (resultado.estado === 'down') {
      this.registro.warn({ evento: 'monitor.ia', mensaje: resultado.mensaje });
    }
    try {
      await this.encolador.enviar(COLA_MONITOR_IA, resultado);
    } catch (error) {
      // Sin cola no llega nada a Kuma, que lo marca caído solo.
      this.registro.warn({ evento: 'monitor.ia_sin_cola', error: tipoDe(error) });
    }
  }

  async revisar(): Promise<ResultadoMonitorIa> {
    const config = await this.gateway.configuracion('ASESOR', { crudo: true });
    if (!config) return { estado: 'down', mensaje: 'El asesor no tiene un modelo guardado.' };
    if (!config.prompt) return { estado: 'down', mensaje: 'El asesor no tiene un prompt activo.' };
    if (await this.gateway.detenida()) {
      return {
        estado: 'down',
        mensaje: 'La IA está detenida: se alcanzó el tope de gasto del mes.',
      };
    }
    // Al tope con DEGRADAR, el chat sigue con el modelo económico y sin respaldo.
    const economico = await this.gateway.modeloAlTope();
    if (economico) {
      const nombre = NOMBRE[economico.proveedor];
      const lista = await this.gateway.modelos(economico.proveedor);
      return lista.estado === 'ok'
        ? { estado: 'up', mensaje: `Al tope del mes responde el modelo económico (${nombre}).` }
        : { estado: 'down', mensaje: MOTIVO[lista.estado](nombre) };
    }
    const principal = config.principal.proveedor;
    const lista = await this.gateway.modelos(principal);
    if (lista.estado === 'ok') {
      return { estado: 'up', mensaje: `${NOMBRE[principal]} acepta la clave.` };
    }
    const falla = MOTIVO[lista.estado](NOMBRE[principal]);
    const respaldo = config.respaldo?.proveedor;
    if (respaldo && respaldo !== principal) {
      const deRespaldo = await this.gateway.modelos(respaldo);
      if (deRespaldo.estado === 'ok') {
        return { estado: 'up', mensaje: `${falla} Responde el respaldo (${NOMBRE[respaldo]}).` };
      }
    }
    return { estado: 'down', mensaje: falla };
  }
}

function tipoDe(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}
