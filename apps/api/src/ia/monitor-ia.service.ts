import type { ProveedorIA } from '@interoffice/db';
import { crearAvisoKuma, type AvisarKuma, type EstadoKuma } from '@interoffice/shared/aviso-kuma';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { ENTORNO } from '../configuracion.js';
import type { Entorno } from '../entorno.js';
import { GatewayIaService, type ListaModelos } from './gateway.service.js';

/** Cada cuánto se revisa. En Kuma, el monitor Push espera unos 10 minutos (docs/05 §9). */
export const CADA_MS = 5 * 60_000;

/** Para las pruebas: otro aviso (sin red). */
export const AVISO_KUMA_IA = Symbol('AVISO_KUMA_IA');

export interface ResultadoMonitorIa {
  estado: EstadoKuma;
  mensaje: string;
}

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
 * sigue: queda arriba, con el aviso. Lo revisa la API porque solo el gateway descifra las claves
 * (docs/03 §20): el worker no las tiene. Avisa por Caddy en la red `aviso-kuma`, como el worker.
 */
@Injectable()
export class MonitorIaService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly registro = new Logger(MonitorIaService.name);
  private reloj: NodeJS.Timeout | undefined;
  private readonly avisar: AvisarKuma | null;

  constructor(
    @Inject(GatewayIaService) private readonly gateway: GatewayIaService,
    @Inject(ENTORNO) entorno: Entorno,
    @Optional() @Inject(AVISO_KUMA_IA) avisoPrueba?: AvisarKuma,
  ) {
    if (entorno.KUMA_PUSH_IA === false) {
      // Sin la ficha: es la que deja marcar el monitor.
      this.registro.warn('KUMA_PUSH_IA no es una URL de push de Kuma: el monitor queda apagado.');
    }
    this.avisar =
      avisoPrueba ??
      (entorno.KUMA_PUSH_IA
        ? crearAvisoKuma({
            ficha: entorno.KUMA_PUSH_IA,
            base: entorno.KUMA_URL,
            log: (texto) => this.registro.warn(texto),
          })
        : null);
  }

  onApplicationBootstrap(): void {
    if (!this.avisar) return;
    void this.revisarYAvisar();
    this.reloj = setInterval(() => void this.revisarYAvisar(), CADA_MS);
    // No retiene el proceso al apagar.
    this.reloj.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.reloj);
  }

  /** Revisa y le dice a Kuma. Nunca lanza: un error es «down» con su tipo. */
  async revisarYAvisar(): Promise<void> {
    if (!this.avisar) return;
    let resultado: ResultadoMonitorIa;
    try {
      resultado = await this.revisar();
    } catch (error) {
      // La BD no respondió, por ejemplo. Solo el tipo: el mensaje puede traer la URL.
      const tipo = error instanceof Error ? error.name : typeof error;
      resultado = { estado: 'down', mensaje: `No se pudo revisar (${tipo}).` };
    }
    if (resultado.estado === 'down') {
      this.registro.warn({ evento: 'monitor.ia', mensaje: resultado.mensaje });
    }
    await this.avisar(resultado.estado, resultado.mensaje);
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
    const principal = config.principal.proveedor;
    const lista = await this.gateway.modelos(principal);
    if (lista.estado === 'ok') {
      return { estado: 'up', mensaje: `${nombre(principal)} acepta la clave.` };
    }
    const falla = MOTIVO[lista.estado](nombre(principal));
    const respaldo = config.respaldo?.proveedor;
    if (respaldo && respaldo !== principal) {
      const deRespaldo = await this.gateway.modelos(respaldo);
      if (deRespaldo.estado === 'ok') {
        return { estado: 'up', mensaje: `${falla} Responde el respaldo (${nombre(respaldo)}).` };
      }
    }
    return { estado: 'down', mensaje: falla };
  }
}

const NOMBRE: Record<ProveedorIA, string> = {
  OPENAI: 'OpenAI',
  ANTHROPIC: 'Anthropic',
  GOOGLE: 'Google',
};

function nombre(proveedor: ProveedorIA): string {
  return NOMBRE[proveedor];
}
