import { Inject, Injectable } from '@nestjs/common';
import {
  type AccionTope,
  AgenteIA,
  type ClientePrisma,
  Prisma,
  ProveedorIA,
} from '@interoffice/db';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { Compartida } from '../comun/compartida.js';
import { ErrorApi } from '../comun/error-api.js';
import { PRISMA } from '../configuracion.js';
import { modelosSinPrecio } from '../ia/precios.service.js';
import {
  alertasAlcanzadas,
  DESFASE_COLOMBIA_MS,
  instantesDelRango,
  type Periodos,
  periodos,
  type RangoDias,
  porcentajeUsado,
  proyectarMes,
  redondearUsd,
  topeAlcanzado,
  ZONA_HORARIA,
} from './periodos.js';

/** Opciones del tablero; las pruebas las acortan. */
export interface OpcionesGasto {
  /** Cada cuánto el flujo revisa si hubo gasto nuevo. */
  intervaloMs: number;
  /** Cada cuánto se manda el resumen aunque no haya cambios (p. ej. cambió el día). */
  refrescoMs: number;
  /** Cada cuánto se manda un comentario para que Cloudflare no corte la conexión (100 s). */
  latidoMs: number;
  /** Tras este tiempo el flujo se cierra y el panel abre otro: vuelve a pasar por la guardia. */
  duracionMaxMs: number;
  /** Flujos abiertos a la vez por sesión y en toda la API. */
  maxPorSesion: number;
  maxTotal: number;
  /** La hora actual (las pruebas la fijan). */
  ahora: () => Date;
  /**
   * La llave pública del gasto real (ADR-047), solo para las pruebas. Sin ella se lee el archivo
   * de `COSTOS_LLAVE_PUBLICA_FILE`.
   */
  llavePublicaCostos?: () => string | null;
}

export const OPCIONES_GASTO = Symbol('OPCIONES_GASTO');

export const OPCIONES_GASTO_DEFECTO: OpcionesGasto = {
  intervaloMs: 5_000,
  refrescoMs: 60_000,
  latidoMs: 20_000,
  duracionMaxMs: 10 * 60_000,
  maxPorSesion: 3,
  maxTotal: 10,
  ahora: () => new Date(),
};

/** Un «Leer ahora» sin atender en este tiempo quiere decir que el lector no responde. */
export const PEDIDO_ATRASADO_MS = 5 * 60_000;

/** El pedido de lectura todavía sin atender: posterior a la última vuelta, buena o con error. */
function pendiente(
  lectura: { pedidoAt: Date | null; leidoAt: Date | null; errorAt: Date | null } | null,
): Date | null {
  if (!lectura?.pedidoAt) return null;
  const ultima = Math.max(lectura.leidoAt?.getTime() ?? 0, lectura.errorAt?.getTime() ?? 0);
  return lectura.pedidoAt.getTime() > ultima ? lectura.pedidoAt : null;
}

/** Conversaciones más costosas del mes que muestra el tablero. */
export const MAX_CONVERSACIONES = 10;
/** Cuánto se reusan las cuentas de un periodo que ya terminó. */
export const VIGENCIA_CERRADO_MS = 10 * 60_000;

/** Llave del bloqueo de Postgres que ordena dos cambios del presupuesto a la vez. */
const BLOQUEO_PRESUPUESTO = 4_005_001;

export interface DatosPresupuesto {
  topeMensualUsd: number;
  alertasPct: number[];
  accionAlTope: AccionTope;
  /** `undefined` deja el que había; `null` lo quita. */
  economico?: { proveedor: ProveedorIA; modelo: string } | null | undefined;
}

/** El modelo económico guardado, o `null`. */
const economicoDe = (fila: {
  proveedorEconomico: ProveedorIA | null;
  modeloEconomico: string | null;
}) =>
  fila.proveedorEconomico && fila.modeloEconomico
    ? { proveedor: fila.proveedorEconomico, modelo: fila.modeloEconomico }
    : null;

const num = (valor: Prisma.Decimal | number | null | undefined) =>
  valor === null || valor === undefined ? 0 : redondearUsd(Number(valor));

interface Suma {
  _count: { _all: number };
  _sum: {
    costoUsd: Prisma.Decimal | null;
    tokensIn: number | null;
    tokensOut: number | null;
  };
}

function totales(suma: Suma) {
  return {
    costoUsd: num(suma._sum.costoUsd),
    llamadas: suma._count._all,
    tokensIn: suma._sum.tokensIn ?? 0,
    tokensOut: suma._sum.tokensOut ?? 0,
  };
}

const SUMA = {
  _count: { _all: true },
  _sum: { costoUsd: true, tokensIn: true, tokensOut: true },
} as const;

type Resumen = Awaited<ReturnType<GastoService['resumen']>>;

/**
 * Lo que muestra el tablero aparte de hoy y del mes: un periodo de días de Colombia y, si se
 * pide, otro para comparar (el panel lo calcula: «Este mes» se compara con los mismos días del
 * mes anterior; los demás, con los días justo antes).
 */
export interface PeriodoGasto {
  rango: RangoDias;
  comparar: RangoDias | null;
}

const dos = (n: number) => String(n).padStart(2, '0');

/** Sin periodo elegido: este mes hasta hoy, comparado con los mismos días del mes anterior. */
export function periodoPorDefecto(p: Pick<Periodos, 'hoy' | 'mes'>): PeriodoGasto {
  const [anio, mes, dia] = p.hoy.split('-').map(Number) as [number, number, number];
  const anterior = new Date(Date.UTC(anio, mes - 2, 1));
  const ultimoAnterior = new Date(Date.UTC(anio, mes - 1, 0)).getUTCDate();
  const prefijo = `${anterior.getUTCFullYear()}-${dos(anterior.getUTCMonth() + 1)}`;
  return {
    rango: { desde: `${p.mes}-01`, hasta: p.hoy },
    comparar: { desde: `${prefijo}-01`, hasta: `${prefijo}-${dos(Math.min(dia, ultimoAnterior))}` },
  };
}

/** La llave de un periodo, para compartir su resumen entre los flujos que lo miran. */
export function llaveDelPeriodo(periodo: PeriodoGasto | null): string {
  if (!periodo) return '';
  const { rango, comparar } = periodo;
  return [rango.desde, rango.hasta, comparar?.desde ?? '', comparar?.hasta ?? ''].join('|');
}

/**
 * Gasto de la IA (tarea 4.5, docs/04 §7): suma los `UsageEvent` que registra el gateway (fase
 * 5) por día y mes de Colombia, por agente, por modelo y por conversación, y el presupuesto
 * del mes. Todo en dólares, como cobran los proveedores (context/12 B41).
 */
@Injectable()
export class GastoService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
    @Inject(OPCIONES_GASTO) private readonly opciones: OpcionesGasto,
  ) {
    this.firmas = new Compartida<string>(opciones.intervaloMs / 2);
    // Una llave por firma y periodo; tantas como flujos caben abiertos.
    this.resumenes = new Compartida<Resumen>(opciones.intervaloMs, opciones.maxTotal);
    // Dos por flujo: el periodo y el de comparar.
    this.cerrados = new Compartida<unknown>(VIGENCIA_CERRADO_MS, opciones.maxTotal * 2);
  }

  /** Una sola firma por medio intervalo, sin importar cuántos flujos haya abiertos. */
  private readonly firmas: Compartida<string>;
  /** Un resumen por firma, periodo e intervalo, con hasta `maxTotal` periodos a la vez. */
  private readonly resumenes: Compartida<Resumen>;
  /**
   * Las cuentas de un periodo que terminó antes de hoy: un gasto nuevo no las cambia (la firma
   * solo mira el mes), así que no se repiten con cada gasto. Duran `VIGENCIA_CERRADO_MS` por si
   * el borrado nocturno quita la conversación de alguna llamada.
   */
  private readonly cerrados: Compartida<unknown>;

  /** Calcula, o reusa si el periodo ya está cerrado. */
  private delRango<T>(
    tipo: string,
    rango: RangoDias,
    hoy: string,
    calcular: () => Promise<T>,
  ): Promise<T> {
    if (rango.hasta >= hoy) return calcular();
    return this.cerrados.obtener(`${tipo}#${rango.desde}#${rango.hasta}`, calcular) as Promise<T>;
  }

  /**
   * La firma para los flujos (auditoría de la 4.5): cada flujo puede ver un cambio hasta medio
   * intervalo más tarde, a cambio de una consulta en vez de una por flujo.
   */
  firmaCompartida(): Promise<string> {
    return this.firmas.obtener('', () => this.firma());
  }

  /**
   * El resumen para los flujos: si otro flujo ya lo pidió para la misma firma hace menos de un
   * intervalo, se reusa. Así un gasto nuevo no lanza las consultas del resumen una vez por
   * flujo, compitiendo con el chat por el pool de la BD.
   */
  resumenCompartido(firma: string, periodo: PeriodoGasto | null = null): Promise<Resumen> {
    return this.resumenes.obtener(`${firma}#${llaveDelPeriodo(periodo)}`, () =>
      this.resumen(periodo),
    );
  }

  async resumen(elegido: PeriodoGasto | null = null) {
    const ahora = this.opciones.ahora();
    const p = periodos(ahora);
    const periodo = elegido ?? periodoPorDefecto(p);
    const comparar = periodo.comparar;
    const enMes = { createdAt: { gte: p.inicioMes, lt: p.finMes } };
    const enHoy = { createdAt: { gte: p.inicioHoy, lt: p.finHoy } };

    const [hoy, mes, agentesHoy, presupuesto, delPeriodo, anterior, sinPrecio] = await Promise.all([
      this.bd.usageEvent.aggregate({ where: enHoy, ...SUMA }),
      this.bd.usageEvent.aggregate({ where: enMes, ...SUMA }),
      this.bd.usageEvent.groupBy({ by: ['agente'], where: enHoy, _sum: { costoUsd: true } }),
      this.bd.budgetConfig.findUnique({ where: { id: 1 } }),
      this.delRango('gasto', periodo.rango, p.hoy, () => this.gastoDelRango(periodo.rango)),
      comparar ? this.delRango('total', comparar, p.hoy, () => this.totalDelRango(comparar)) : null,
      modelosSinPrecio(this.bd, ahora),
    ]);

    const economico = presupuesto ? economicoDe(presupuesto) : null;
    const problemaEconomico = economico ? await this.problemaDelEconomico(economico) : null;
    const totalMes = totales(mes);
    return {
      generadoAt: ahora,
      zonaHoraria: ZONA_HORARIA,
      dia: p.hoy,
      mes: p.mes,
      diasDelMes: p.diasDelMes,
      /** Fracción del mes que ya pasó (de 0 a 1): con ella el panel dice cuándo se pasaría el tope. */
      transcurridoMes: p.transcurrido,
      /**
       * Los modelos en uso sin precio: sus llamadas se guardan con costo 0, así que las cifras de
       * arriba no las cuentan. El panel lo avisa (lo cobrado de verdad sale de cada proveedor).
       */
      sinPrecio: sinPrecio.map(({ proveedor, modelo }) => ({ proveedor, modelo })),
      hoy: totales(hoy),
      totalMes,
      proyeccionMesUsd: proyectarMes(totalMes.costoUsd, p),
      /** Lo de hoy de cada agente; lo del periodo va en `periodo.porAgente`. */
      hoyPorAgente: Object.values(AgenteIA).map((agente) => ({
        agente,
        costoUsd: num(agentesHoy.find((a) => a.agente === agente)?._sum.costoUsd),
      })),
      periodo: {
        ...periodo.rango,
        ...delPeriodo,
        anterior: periodo.comparar && anterior ? { ...periodo.comparar, total: anterior } : null,
      },
      presupuesto: presupuesto
        ? {
            topeMensualUsd: num(presupuesto.topeMensualUsd),
            alertasPct: presupuesto.alertasPct,
            accionAlTope: presupuesto.accionAlTope,
            economico,
            /** Por qué el modelo económico no serviría hoy (sin clave o sin precio), o `null`. */
            problemaEconomico,
            updatedAt: presupuesto.updatedAt,
            usadoPct: porcentajeUsado(totalMes.costoUsd, num(presupuesto.topeMensualUsd)),
            alertasAlcanzadas: alertasAlcanzadas(
              totalMes.costoUsd,
              num(presupuesto.topeMensualUsd),
              presupuesto.alertasPct,
            ),
            topeAlcanzado: topeAlcanzado(totalMes.costoUsd, num(presupuesto.topeMensualUsd)),
          }
        : null,
    };
  }

  /**
   * El gasto real de la IA en el periodo (ADR-046): lo que cobró cada proveedor según su cuenta
   * (`CostoProveedor`, que llena el worker), junto a lo que calculó el sistema para los mismos
   * días. Los proveedores cuentan por día UTC: el periodo se toma en días UTC, no de Colombia,
   * para comparar lo mismo. El monto va en la moneda del proveedor, sin convertir.
   */
  async realDeProveedores(elegido: PeriodoGasto | null = null) {
    const p = periodos(this.opciones.ahora());
    const { desde, hasta } = (elegido ?? periodoPorDefecto(p)).rango;
    const inicio = new Date(`${desde}T00:00:00Z`);
    const ultimo = new Date(`${hasta}T00:00:00Z`);
    const fin = new Date(ultimo.getTime() + 24 * 60 * 60_000);
    const enDias = { dia: { gte: inicio, lte: ultimo } };
    const [totales, servicios, estimado, lecturas, credenciales] = await Promise.all([
      this.bd.costoProveedor.groupBy({
        by: ['proveedor', 'moneda'],
        where: enDias,
        _sum: { monto: true },
        orderBy: [{ proveedor: 'asc' }, { moneda: 'asc' }],
      }),
      this.bd.costoProveedor.groupBy({
        by: ['proveedor', 'servicio', 'moneda'],
        where: { ...enDias, servicio: { not: '' } },
        _sum: { monto: true },
        orderBy: [{ proveedor: 'asc' }, { servicio: 'asc' }],
      }),
      this.bd.usageEvent.groupBy({
        by: ['proveedor'],
        where: { createdAt: { gte: inicio, lt: fin } },
        _sum: { costoUsd: true },
      }),
      this.bd.lecturaCosto.findMany(),
      this.bd.credencialCosto.findMany({
        select: { proveedor: true, ultimos4: true, tabla: true, actualizadoAt: true },
      }),
    ]);
    const monto = (v: Prisma.Decimal | null) => (v ?? new Prisma.Decimal(0)).toFixed(6);
    return {
      desde,
      hasta,
      proveedores: Object.values(ProveedorIA).map((proveedor) => {
        const lectura = lecturas.find((l) => l.proveedor === proveedor) ?? null;
        const credencial = credenciales.find((c) => c.proveedor === proveedor) ?? null;
        return {
          proveedor,
          /** Con credencial pegada en el panel (ADR-047): solo sus últimos 4 y la tabla. */
          conexion: credencial
            ? {
                ultimos4: credencial.ultimos4,
                tabla: credencial.tabla,
                actualizadoAt: credencial.actualizadoAt,
              }
            : null,
          /** «Leer ahora» pendiente: posterior a la última lectura (buena o con error). */
          pedidoAt: pendiente(lectura),
          /**
           * Pendiente hace más de 5 minutos: el lector (`worker-costos`) no está respondiendo. El
           * panel lo dice y deja pedir otra vez.
           */
          pedidoAtrasado:
            (pendiente(lectura)?.getTime() ?? Infinity) <
            this.opciones.ahora().getTime() - PEDIDO_ATRASADO_MS,
          /** Sin ninguna lectura buena todavía (sin conectar, o esperando la primera). */
          leido: lectura?.leidoAt !== null && lectura?.leidoAt !== undefined,
          leidoAt: lectura?.leidoAt ?? null,
          /** El último día terminado (UTC) con datos; los últimos pueden cambiar todavía. */
          datosHasta: lectura?.datosHasta?.toISOString().slice(0, 10) ?? null,
          /** El primer día con datos: antes no se leyó (no es un cobro de cero). */
          cubreDesde: lectura?.cubreDesde?.toISOString().slice(0, 10) ?? null,
          /** El tipo del último error, si es posterior a la última lectura buena. */
          error:
            lectura?.error && (!lectura.leidoAt || (lectura.errorAt ?? 0) > lectura.leidoAt)
              ? { tipo: lectura.error, at: lectura.errorAt }
              : null,
          totales: totales
            .filter((t) => t.proveedor === proveedor)
            .map((t) => ({ moneda: t.moneda, monto: monto(t._sum.monto) })),
          servicios: servicios
            .filter((s) => s.proveedor === proveedor)
            .map((s) => ({ servicio: s.servicio, moneda: s.moneda, monto: monto(s._sum.monto) })),
          estimadoUsd: num(estimado.find((e) => e.proveedor === proveedor)?._sum.costoUsd),
        };
      }),
    };
  }

  /** El total de un periodo (solo para comparar). */
  private async totalDelRango(rango: RangoDias) {
    const { inicio, fin } = instantesDelRango(rango);
    return totales(
      await this.bd.usageEvent.aggregate({
        where: { createdAt: { gte: inicio, lt: fin } },
        ...SUMA,
      }),
    );
  }

  /**
   * El gasto de un periodo de días de Colombia: el total, cuánto cada día (solo los días con
   * gasto: el panel pone 0 en los demás), por agente, por modelo y por conversación.
   */
  private async gastoDelRango(rango: RangoDias) {
    const { inicio, fin } = instantesDelRango(rango);
    const enRango = { createdAt: { gte: inicio, lt: fin } };
    const desfaseSegundos = DESFASE_COLOMBIA_MS / 1000;
    const [total, porDia, agentes, modelos, conversaciones, mayores] = await Promise.all([
      this.bd.usageEvent.aggregate({ where: enRango, ...SUMA }),
      this.bd.$queryRaw<{ dia: string; costo: Prisma.Decimal }[]>`
        SELECT to_char(("createdAt" - make_interval(secs => ${desfaseSegundos}))::date, 'YYYY-MM-DD') AS dia,
               sum("costoUsd") AS costo
        FROM "UsageEvent"
        WHERE "createdAt" >= ${inicio} AND "createdAt" < ${fin}
        GROUP BY 1
        ORDER BY 1`,
      this.bd.usageEvent.groupBy({ by: ['agente'], where: enRango, ...SUMA }),
      this.bd.usageEvent.groupBy({
        by: ['proveedor', 'modelo'],
        where: enRango,
        ...SUMA,
        orderBy: [{ _sum: { costoUsd: 'desc' } }, { proveedor: 'asc' }, { modelo: 'asc' }],
      }),
      this.bd.$queryRaw<{ cantidad: number; con: Prisma.Decimal; sin: Prisma.Decimal }[]>`
        SELECT count(DISTINCT "conversationId")::int AS cantidad,
               coalesce(sum("costoUsd") FILTER (WHERE "conversationId" IS NOT NULL), 0) AS con,
               coalesce(sum("costoUsd") FILTER (WHERE "conversationId" IS NULL), 0) AS sin
        FROM "UsageEvent"
        WHERE "createdAt" >= ${inicio} AND "createdAt" < ${fin}`,
      this.bd.usageEvent.groupBy({
        by: ['conversationId'],
        where: { ...enRango, conversationId: { not: null } },
        ...SUMA,
        orderBy: [{ _sum: { costoUsd: 'desc' } }, { conversationId: 'asc' }],
        take: MAX_CONVERSACIONES,
      }),
    ]);
    const inicios = await this.bd.conversation.findMany({
      where: { id: { in: mayores.flatMap((fila) => fila.conversationId ?? []) } },
      select: { id: true, createdAt: true, estado: true },
    });
    const fila = conversaciones[0];
    const cantidad = fila?.cantidad ?? 0;
    const conConversacion = num(fila?.con);
    return {
      total: totales(total),
      porDia: porDia.map((d) => ({ dia: d.dia, costoUsd: num(d.costo) })),
      porAgente: Object.values(AgenteIA).map((agente) => {
        const delRango = agentes.find((a) => a.agente === agente);
        return {
          agente,
          ...(delRango
            ? totales(delRango)
            : { costoUsd: 0, llamadas: 0, tokensIn: 0, tokensOut: 0 }),
        };
      }),
      porModelo: modelos.map((m) => ({ proveedor: m.proveedor, modelo: m.modelo, ...totales(m) })),
      conversaciones: {
        cantidad,
        promedioUsd: cantidad > 0 ? redondearUsd(conConversacion / cantidad) : null,
        sinConversacionUsd: num(fila?.sin),
        mayores: mayores.map((m) => {
          const conversacion = inicios.find((c) => c.id === m.conversationId);
          return {
            id: m.conversationId,
            inicio: conversacion?.createdAt ?? null,
            estado: conversacion?.estado ?? null,
            ...totales(m),
          };
        }),
      },
    };
  }

  /**
   * Lo mínimo para saber si el resumen cambió: el día, cuántos eventos y cuánto suman en el
   * mes, el último y la fecha del presupuesto. Una consulta liviana cada pocos segundos.
   */
  async firma(): Promise<string> {
    const p = periodos(this.opciones.ahora());
    const [mes, presupuesto] = await Promise.all([
      this.bd.usageEvent.aggregate({
        where: { createdAt: { gte: p.inicioMes, lt: p.finMes } },
        _count: { _all: true },
        _sum: { costoUsd: true },
        _max: { createdAt: true },
      }),
      this.bd.budgetConfig.findUnique({ where: { id: 1 }, select: { updatedAt: true } }),
    ]);
    return [
      p.hoy,
      mes._count._all,
      mes._sum.costoUsd?.toString() ?? '0',
      mes._max.createdAt?.toISOString() ?? '',
      presupuesto?.updatedAt.toISOString() ?? '',
    ].join('|');
  }

  /** Fija el tope del mes, sus alertas y qué hace el gateway al llegar (fase 5). */
  async guardarPresupuesto(datos: DatosPresupuesto, actor: Actor) {
    const problema = datos.economico ? await this.problemaDelEconomico(datos.economico) : null;
    if (problema) {
      const mensaje = `${problema} Corríjalo antes de elegirlo.`;
      throw new ErrorApi(400, 'economico_no_usable', mensaje, [{ campo: 'economico', mensaje }]);
    }
    const alertasPct = [...new Set(datos.alertasPct)].sort((a, b) => a - b);
    const economico =
      datos.economico === undefined
        ? {}
        : {
            proveedorEconomico: datos.economico?.proveedor ?? null,
            modeloEconomico: datos.economico?.modelo ?? null,
          };
    return this.bd.$transaction(async (tx) => {
      // Dos cambios a la vez se ordenan: cada auditoría lleva el «antes» que de verdad
      // sobrescribió, y la primera creación no choca con otra (P2002).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BLOQUEO_PRESUPUESTO})`;
      const antes = await tx.budgetConfig.findUnique({ where: { id: 1 } });
      const guardado = await tx.budgetConfig.upsert({
        where: { id: 1 },
        create: {
          id: 1,
          topeMensualUsd: datos.topeMensualUsd,
          alertasPct,
          accionAlTope: datos.accionAlTope,
          ...economico,
        },
        update: {
          topeMensualUsd: datos.topeMensualUsd,
          alertasPct,
          accionAlTope: datos.accionAlTope,
          ...economico,
        },
      });
      const foto = (fila: typeof guardado) => {
        const modelo = economicoDe(fila);
        return {
          topeMensualUsd: fila.topeMensualUsd.toString(),
          alertasPct: fila.alertasPct.join(','),
          accionAlTope: fila.accionAlTope,
          economico: modelo ? `${modelo.proveedor}:${modelo.modelo}` : null,
        };
      };
      await this.auditoria.registrarCambio(
        {
          actorId: actor.actorId,
          accion: antes ? 'presupuesto_ia.cambiado' : 'presupuesto_ia.creado',
          entidad: 'BudgetConfig',
          entidadId: '1',
          antes: antes ? foto(antes) : null,
          despues: foto(guardado),
          ip: actor.ip,
        },
        tx,
      );
      return {
        topeMensualUsd: num(guardado.topeMensualUsd),
        alertasPct: guardado.alertasPct,
        accionAlTope: guardado.accionAlTope,
        economico: economicoDe(guardado),
        updatedAt: guardado.updatedAt,
      };
    });
  }
  /**
   * Por qué el modelo económico no serviría al tope, o `null` si sirve. Debe tener su proveedor
   * con una clave activa y un precio que ya rija: si no, al tope el gateway fallaría en cada
   * mensaje o gastaría sin medir (revisión de la 5.5). Se exige al guardarlo, y el tablero lo
   * avisa si después quitan la clave o el precio.
   */
  private async problemaDelEconomico(modelo: {
    proveedor: ProveedorIA;
    modelo: string;
  }): Promise<string | null> {
    const [clave, precio] = await Promise.all([
      this.bd.aIProviderConfig.findFirst({
        where: { proveedor: modelo.proveedor, activo: true },
        select: { id: true },
      }),
      this.bd.modelPricing.findFirst({
        where: {
          proveedor: modelo.proveedor,
          modelo: modelo.modelo,
          vigenteDesde: { lte: this.opciones.ahora() },
        },
        select: { id: true },
      }),
    ]);
    if (!clave) return 'El proveedor del modelo económico no tiene una clave activa.';
    if (!precio)
      return 'El modelo económico no tiene un precio que ya rija: su gasto no se mediría.';
    return null;
  }
}
