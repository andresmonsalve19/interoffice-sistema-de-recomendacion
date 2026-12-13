import { Inject, Injectable } from '@nestjs/common';
import type { ModeloElegido } from '@interoffice/ai';
import type { ClientePrisma } from '@interoffice/db';
import { Compartida } from '../comun/compartida.js';
import { PRISMA } from '../configuracion.js';
import { periodos, redondearUsd, topeAlcanzado } from '../gasto/periodos.js';

/** Para las pruebas: la hora actual y cuánto dura la suma del mes en memoria. */
export const OPCIONES_PRESUPUESTO = Symbol('OPCIONES_PRESUPUESTO');
export interface OpcionesPresupuesto {
  ahora: () => Date;
  /** Cada cuánto se vuelve a sumar el gasto del mes. */
  vigenciaMs: number;
}

/**
 * 10 s: la suma del mes se calcula a lo sumo una vez cada 10 s, sin importar cuántas llamadas
 * haya. A cambio, al cruzar el tope pueden pasar algunas llamadas más (ADR-020).
 */
export const OPCIONES_PRESUPUESTO_DEFECTO: OpcionesPresupuesto = {
  ahora: () => new Date(),
  vigenciaMs: 10_000,
};

/** Lo que hace el gateway con el presupuesto del mes en este momento. */
export type EstadoPresupuesto =
  | { alcanzado: false }
  | { alcanzado: true; accion: 'BLOQUEAR' }
  /** `economico` es `null` si nadie lo configuró: entonces la IA también se detiene. */
  | { alcanzado: true; accion: 'DEGRADAR'; economico: ModeloElegido | null };

/**
 * El tope de gasto mensual que fija el panel (tarea 4.5) aplicado por el gateway (tarea 5.5,
 * ADR-020): compara lo gastado en el mes de Colombia con el tope. El presupuesto se lee en cada
 * llamada (un cambio en el panel aplica enseguida); la suma del mes, cada `vigenciaMs`.
 */
@Injectable()
export class PresupuestoService {
  private readonly gastos: Compartida<number>;

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(OPCIONES_PRESUPUESTO) private readonly opciones: OpcionesPresupuesto,
  ) {
    this.gastos = new Compartida<number>(opciones.vigenciaMs);
  }

  async estado(): Promise<EstadoPresupuesto> {
    const config = await this.bd.budgetConfig.findUnique({
      where: { id: 1 },
      select: {
        topeMensualUsd: true,
        accionAlTope: true,
        proveedorEconomico: true,
        modeloEconomico: true,
      },
    });
    if (!config) return { alcanzado: false };
    const gastado = await this.gastoDelMes();
    if (!topeAlcanzado(gastado, redondearUsd(config.topeMensualUsd.toNumber()))) {
      return { alcanzado: false };
    }
    if (config.accionAlTope === 'BLOQUEAR') return { alcanzado: true, accion: 'BLOQUEAR' };
    return {
      alcanzado: true,
      accion: 'DEGRADAR',
      economico:
        config.proveedorEconomico && config.modeloEconomico
          ? { proveedor: config.proveedorEconomico, modelo: config.modeloEconomico }
          : null,
    };
  }

  /** Lo gastado en el mes de Colombia, en USD. La llave es el mes: al cambiar, se suma de nuevo. */
  private gastoDelMes(): Promise<number> {
    const p = periodos(this.opciones.ahora());
    return this.gastos.obtener(p.mes, async () => {
      const suma = await this.bd.usageEvent.aggregate({
        where: { createdAt: { gte: p.inicioMes, lt: p.finMes } },
        _sum: { costoUsd: true },
      });
      return redondearUsd(suma._sum.costoUsd?.toNumber() ?? 0);
    });
  }
}
