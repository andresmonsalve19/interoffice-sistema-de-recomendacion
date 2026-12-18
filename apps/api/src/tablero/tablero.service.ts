import { Inject, Injectable } from '@nestjs/common';
import { AgenteIA, type ClientePrisma, Prisma, type TipoCorreo } from '@interoffice/db';
import {
  CUPO_DIARIO_CORREOS,
  PCT_AVISO_CUPO_CORREOS,
  SEGUIMIENTO_RIESGO_ASUMIDO,
  VERSIONES_AUTORIZACION_CON_SEGUIMIENTO,
} from '@interoffice/shared';
import { ErrorApi } from '../comun/error-api.js';
import { Semaforo } from '../cotizaciones/cotizaciones.service.js';
import { PRISMA, RELOJ, type Reloj } from '../configuracion.js';
import { cobradoDelRango } from '../gasto/cobrado.js';
import {
  instantesDelRango,
  periodos,
  porcentajeUsado,
  proyectarMes,
  type RangoDias,
} from '../gasto/periodos.js';
import { modelosSinPrecio } from '../ia/precios.service.js';
import {
  conSeguimiento,
  desdeSeguimiento,
  conversacionesDel,
  cotizacionesDel,
  enColombia,
  type FiltroTablero,
  type Instantes,
  NO_EVALUACION,
  numero,
  porListaYTipo,
  type ReglaSeguimiento,
} from './consultas.js';
import { agrupar, type Grupo, REGLAS_GRUPOS } from './grupos.js';

/** El periodo del tablero y, si se pide, el periodo con el que se compara. */
export interface PeriodoTablero {
  rango: RangoDias;
  comparar: RangoDias | null;
}

/** Umbrales del diseño, confirmados por el usuario (docs/11 §5 y context/12 B94 punto 21). */
export const UMBRALES_TABLERO = {
  mensajesHastaCotizar: 15,
  diasParaLlamar: 7,
  diasNuevos: 30,
  filasPorLista: 100,
  topDemanda: 10,
  topBusquedas: 20,
} as const;

/** Días que se pueden pedir en «No vuelven». */
export const DIAS_NO_VUELVEN = [30, 60, 90] as const;

const DIA_MS = 24 * 60 * 60_000;
const TABLEROS_A_LA_VEZ = 2;
const MEJORES_POR_GRUPO = 200;
const TABLEROS_EN_ESPERA = 4;

/**
 * El tablero del Inicio (etapa 9, ADR-044): cifras del negocio por periodo, con los filtros de
 * lista y tipo de cliente y la hora de Colombia. Todo se lee de la BD; nada sale del modelo.
 * Las listas con nombres (`clientes`) quedan en la auditoría desde el controlador.
 */
@Injectable()
export class TableroService {
  /**
   * Quién sale con nombre en las listas. Al poner `SEGUIMIENTO_RIESGO_ASUMIDO` en `false`, solo
   * quien aceptó la autorización nueva (ADR-044 punto 1). Las pruebas lo cambian.
   */
  seguimiento: ReglaSeguimiento = {
    riesgoAsumido: SEGUIMIENTO_RIESGO_ASUMIDO,
    versiones: VERSIONES_AUTORIZACION_CON_SEGUIMIENTO,
  };

  /**
   * Cada tablero lanza unas 25 consultas a la vez: solo 2 se calculan juntos y 4 esperan, para
   * no quitarle conexiones de la BD al chat de los clientes.
   */
  private readonly semaforo = new Semaforo(
    TABLEROS_A_LA_VEZ,
    TABLEROS_EN_ESPERA,
    () =>
      new ErrorApi(
        503,
        'ocupado',
        'El tablero se está calculando varias veces: intente en unos segundos.',
      ),
  );

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(RELOJ) private readonly reloj: Reloj,
  ) {}

  private ahora(): Date {
    return new Date(this.reloj());
  }

  /** Las cifras sin nombres: resumen, embudo, demanda, costos, correo y calidad. */
  resumen(periodo: PeriodoTablero, f: FiltroTablero) {
    return this.semaforo.con(() => this.calcularResumen(periodo, f));
  }

  private async calcularResumen(periodo: PeriodoTablero, f: FiltroTablero) {
    const r = instantesDelRango(periodo.rango);
    const c = periodo.comparar ? instantesDelRango(periodo.comparar) : null;
    const [actual, anterior, embudo, demanda, costos, correo, atencion, llamar] = await Promise.all(
      [
        this.cifras(r, f),
        c ? this.cifras(c, f) : null,
        this.embudo(periodo.rango, r, f),
        this.demanda(r, f),
        this.costos(periodo.rango, r),
        this.correo(r),
        this.atencion(r, f),
        this.paraLlamarHoy(f),
      ],
    );
    return {
      generadoAt: this.ahora(),
      /** El día de hoy en Colombia: el panel arma los periodos rápidos con él, no con su reloj. */
      hoy: periodos(this.ahora()).hoy,
      zonaHoraria: 'America/Bogota',
      periodo: { ...periodo.rango, comparar: periodo.comparar },
      filtros: f,
      cifras: { actual, anterior },
      embudo,
      demanda,
      costos: {
        ...costos,
        porConversacionUsd: actual.conversaciones
          ? costos.periodoUsd / actual.conversaciones
          : null,
        porCotizacionUsd: actual.cotizaciones ? costos.periodoUsd / actual.cotizaciones : null,
      },
      correo,
      atencion,
      /** Cuántos clientes hay en «Para llamar hoy», sin sus nombres (la lista va en `clientes`). */
      paraLlamarHoy: llamar,
      umbrales: UMBRALES_TABLERO,
    };
  }

  /** Clientes con una cotización en los últimos días de «Para llamar hoy». */
  private async paraLlamarHoy(f: FiltroTablero): Promise<number> {
    const desde = new Date(this.ahora().getTime() - UMBRALES_TABLERO.diasParaLlamar * DIA_MS);
    const [fila] = await this.bd.$queryRaw<{ clientes: bigint }[]>`
      SELECT count(DISTINCT q."clientId") AS clientes
      FROM "Quote" q
      JOIN "Client" cl ON cl.id = q."clientId"
      LEFT JOIN "ClientSession" s ON s.id = q."sessionId"
      WHERE q."createdAt" >= ${desde}
        AND ${NO_EVALUACION}
        AND ${porListaYTipo(f, Prisma.sql`q."priceListNumero"`)}`;
    return numero(fila?.clientes);
  }

  /** Las cifras de arriba del tablero en un periodo. */
  private async cifras(r: Instantes, f: FiltroTablero) {
    const [fila] = await this.bd.$queryRaw<
      {
        conversaciones: bigint;
        cotizaciones: bigint;
        valor: unknown;
        conversan_y_cotizan: bigint;
        ia: unknown;
      }[]
    >`
      WITH ${conversacionesDel(r, f)}, ${cotizacionesDel(r, f)}
      SELECT
        (SELECT count(*) FROM conv) AS conversaciones,
        (SELECT count(*) FROM cot) AS cotizaciones,
        (SELECT COALESCE(sum(subtotal), 0) FROM cot) AS valor,
        (SELECT count(*) FROM conv
          WHERE EXISTS (SELECT 1 FROM "Quote" q WHERE q."conversationId" = conv.id)
        ) AS conversan_y_cotizan,
        (SELECT COALESCE(sum("costoUsd"), 0) FROM "UsageEvent"
          WHERE "createdAt" >= ${r.inicio} AND "createdAt" < ${r.fin}) AS ia`;
    const conversaciones = numero(fila?.conversaciones);
    const cotizaciones = numero(fila?.cotizaciones);
    const valor = numero(fila?.valor);
    return {
      conversaciones,
      cotizaciones,
      valorSinIva: valor,
      ticketPromedio: cotizaciones ? Math.round(valor / cotizaciones) : null,
      /** Conversaciones del periodo que terminaron en una cotización, en %. */
      conversanYCotizanPct: conversaciones
        ? Math.round((numero(fila?.conversan_y_cotizan) / conversaciones) * 1000) / 10
        : null,
      iaUsd: numero(fila?.ia),
    };
  }

  /** Sección 1: cuántas sesiones pasan cada paso y dónde se quedan. */
  private async embudo(rango: RangoDias, r: Instantes, f: FiltroTablero) {
    const [visitas, pasos, hastaCotizar, quitados] = await Promise.all([
      this.bd.dailyVisit.aggregate({
        where: {
          dia: {
            gte: new Date(`${rango.desde}T00:00:00Z`),
            lte: new Date(`${rango.hasta}T00:00:00Z`),
          },
        },
        _sum: { visitas: true },
      }),
      this.bd.$queryRaw<
        {
          identifican: bigint;
          conversan: bigint;
          agregan: bigint;
          cotizan: bigint;
          reciben: bigint;
        }[]
      >`
        WITH ses AS (
          SELECT s.id, s."carritoAt"
          FROM "ClientSession" s
          JOIN "PriceList" pl ON pl.id = s."priceListId"
          LEFT JOIN "Client" cl ON cl.id = s."clientId"
          WHERE s."createdAt" >= ${r.inicio} AND s."createdAt" < ${r.fin}
            AND ${NO_EVALUACION}
            AND ${porListaYTipo(f, Prisma.sql`pl."numero"`)}
        )
        SELECT
          count(*) AS identifican,
          -- Monótono: una conversación reabierta pasa a la sesión nueva (ADR-037), pero el
          -- carrito y la cotización se quedan en la vieja; quien llegó más lejos también conversó.
          count(*) FILTER (WHERE EXISTS (
              SELECT 1 FROM "Conversation" c JOIN "Message" m ON m."conversationId" = c.id
              WHERE c."clientSessionId" = ses.id AND m."rol" = 'USUARIO')
            OR ses."carritoAt" IS NOT NULL
            OR EXISTS (SELECT 1 FROM "CartItem" ci WHERE ci."sessionId" = ses.id)
            OR EXISTS (SELECT 1 FROM "Quote" q WHERE q."sessionId" = ses.id)) AS conversan,
          -- La marca es de la 0.22; antes, el carrito que quedó o una cotización.
          count(*) FILTER (WHERE ses."carritoAt" IS NOT NULL
            OR EXISTS (SELECT 1 FROM "CartItem" ci WHERE ci."sessionId" = ses.id)
            OR EXISTS (SELECT 1 FROM "Quote" q WHERE q."sessionId" = ses.id)) AS agregan,
          count(*) FILTER (WHERE EXISTS (
            SELECT 1 FROM "Quote" q WHERE q."sessionId" = ses.id)) AS cotizan,
          count(*) FILTER (WHERE EXISTS (
            SELECT 1 FROM "Quote" q WHERE q."sessionId" = ses.id AND q."envioEstado" = 'ENVIADA'
          )) AS reciben
        FROM ses`,
      this.bd.$queryRaw<{ mensajes: unknown; minutos: unknown; cotizaciones: bigint }[]>`
        WITH ${cotizacionesDel(r, f)},
        -- La primera cotización de cada conversación, de todas las que tuvo; cuenta si cae en
        -- el periodo (una conversación que ya había cotizado antes no empieza de cero).
        primera AS (
          SELECT * FROM (
            SELECT DISTINCT ON (q."conversationId") q.id, q."conversationId" AS cid,
                   q."createdAt" AS qat
            FROM "Quote" q
            WHERE q."conversationId" IN (SELECT cot."conversationId" FROM cot)
            ORDER BY q."conversationId", q."createdAt"
          ) x
          WHERE x.id IN (SELECT cot.id FROM cot)
        )
        SELECT
          avg((SELECT count(*) FROM "Message" m
               WHERE m."conversationId" = p.cid AND m."rol" = 'USUARIO'
                 AND m."createdAt" <= p.qat)) AS mensajes,
          avg(extract(epoch FROM p.qat - (SELECT min(m."createdAt") FROM "Message" m
               WHERE m."conversationId" = p.cid)) / 60) AS minutos,
          count(*) AS cotizaciones
        FROM primera p`,
      this.bd.$queryRaw<{ nombre: string; veces: bigint; unidades: bigint; total: unknown }[]>`
        SELECT max(COALESCE(p."referencia", b."nombre", 'Producto eliminado')) AS nombre,
               count(*) AS veces,
               sum(count(*)) OVER () AS total,
               COALESCE(sum(e."cantidadAntes" - e."cantidadDespues"), 0) AS unidades
        FROM "CartEvent" e
        LEFT JOIN "Product" p ON p.id = e."productId"
        LEFT JOIN "ProductBundle" b ON b.id = e."bundleId"
        LEFT JOIN "Conversation" c ON c.id = e."conversationId"
        LEFT JOIN "Client" cl ON cl.id = e."clientId"
        LEFT JOIN "PriceList" pl ON pl.id = cl."priceListId"
        WHERE e."tipo" = 'QUITAR' AND e."createdAt" >= ${r.inicio} AND e."createdAt" < ${r.fin}
          AND ${porListaYTipo(f, Prisma.sql`COALESCE(c."priceListNumero", pl."numero")`)}
        GROUP BY COALESCE(e."productId", e."bundleId")
        ORDER BY veces DESC, nombre
        LIMIT ${UMBRALES_TABLERO.topDemanda}`,
    ]);
    const p = pasos[0];
    const h = hastaCotizar[0];
    return {
      /** Las visitas son de la entrada: no se pueden filtrar por lista ni tipo. */
      entran: visitas._sum.visitas ?? 0,
      identifican: numero(p?.identifican),
      conversan: numero(p?.conversan),
      agregan: numero(p?.agregan),
      cotizan: numero(p?.cotizan),
      reciben: numero(p?.reciben),
      mensajesHastaCotizar: numero(h?.cotizaciones) ? numero(h?.mensajes) : null,
      minutosHastaCotizar: numero(h?.cotizaciones) ? numero(h?.minutos) : null,
      /** Todas las veces que quitaron algo en el periodo (la lista es solo la de más arriba). */
      quitadosVeces: numero(quitados[0]?.total),
      quitados: quitados.map((q) => ({
        nombre: q.nombre,
        veces: numero(q.veces),
        unidades: numero(q.unidades),
      })),
    };
  }

  /** Sección 4: qué cotizan, por categoría, lo que no se pudo atender y lo que no encontraron. */
  private async demanda(r: Instantes, f: FiltroTablero) {
    const top = UMBRALES_TABLERO.topDemanda;
    const [productos, categorias, noAtendida, busquedas, recomendados] = await Promise.all([
      this.bd.$queryRaw<
        {
          referencia: string;
          codigo: string | null;
          unidades: bigint;
          valor: unknown;
          cotizaciones: bigint;
        }[]
      >`
        WITH ${cotizacionesDel(r, f)}
        SELECT * FROM (
          SELECT max(qi."referencia") AS referencia, max(qi."codigo") AS codigo,
                 sum(qi."cantidad") AS unidades,
                 sum(qi."cantidad"::bigint * qi."precioUnit") AS valor,
                 count(DISTINCT qi."quoteId") AS cotizaciones,
                 row_number() OVER (ORDER BY sum(qi."cantidad"::bigint * qi."precioUnit") DESC)
                   AS por_valor,
                 row_number() OVER (ORDER BY sum(qi."cantidad") DESC) AS por_unidades
          FROM "QuoteItem" qi JOIN cot ON cot.id = qi."quoteId"
          GROUP BY COALESCE(qi."productId", qi."bundleId"), qi."referencia"
        ) x
        -- Los primeros de cada orden (por valor y por unidades), cada uno sobre todos.
        WHERE x.por_valor <= ${top} OR x.por_unidades <= ${top}
        ORDER BY x.valor DESC`,
      this.bd.$queryRaw<{ nombre: string; valor: unknown }[]>`
        WITH ${cotizacionesDel(r, f)}
        SELECT COALESCE(cat."nombre", CASE WHEN qi."bundleId" IS NOT NULL THEN 'Paquetes'
                 ELSE 'Sin categoría' END) AS nombre,
               sum(qi."cantidad"::bigint * qi."precioUnit") AS valor
        FROM "QuoteItem" qi JOIN cot ON cot.id = qi."quoteId"
        LEFT JOIN "Product" p ON p.id = qi."productId"
        LEFT JOIN "Category" cat ON cat.id = p."categoryId"
        GROUP BY 1 ORDER BY valor DESC`,
      this.bd.$queryRaw<
        {
          referencia: string;
          codigo: string | null;
          estado: string | null;
          disponible_desde: Date | null;
          unidades: bigint;
          cotizaciones: bigint;
          valor: unknown;
        }[]
      >`
        WITH ${cotizacionesDel(r, f)}
        SELECT max(qi."referencia") AS referencia, max(qi."codigo") AS codigo,
               max(p."estado"::text) AS estado, max(p."disponibleDesde") AS disponible_desde,
               sum(qi."cantidad") AS unidades, count(DISTINCT qi."quoteId") AS cotizaciones,
               sum(qi."cantidad"::bigint * qi."precioUnit") AS valor
        FROM "QuoteItem" qi JOIN cot ON cot.id = qi."quoteId"
        LEFT JOIN "Product" p ON p.id = qi."productId"
        WHERE qi."motivoConfirmacion" IS NOT NULL
        GROUP BY COALESCE(qi."productId", qi."bundleId"), qi."referencia"
        ORDER BY unidades DESC
        LIMIT ${top}`,
      this.bd.$queryRaw<{ texto: string; veces: bigint; conversaciones: bigint }[]>`
        SELECT min(sm."texto") AS texto, count(*) AS veces,
               count(DISTINCT sm."conversationId") AS conversaciones
        FROM "SearchMiss" sm
        JOIN "Conversation" c ON c.id = sm."conversationId"
        LEFT JOIN "ClientSession" s ON s.id = c."clientSessionId"
        LEFT JOIN "Client" cl ON cl.id = s."clientId"
        WHERE sm."createdAt" >= ${r.inicio} AND sm."createdAt" < ${r.fin}
          AND ${NO_EVALUACION}
          AND ${porListaYTipo(f, Prisma.sql`c."priceListNumero"`)}
        GROUP BY lower(sm."texto")
        ORDER BY veces DESC, texto
        LIMIT ${UMBRALES_TABLERO.topBusquedas}`,
      this.bd.$queryRaw<{ referencia: string; recomendado: bigint; cotizado: bigint }[]>`
        WITH ${cotizacionesDel(r, f)},
        rec AS (
          SELECT r."productId", count(DISTINCT r."conversationId") AS veces
          FROM "Recommendation" r
          JOIN "Conversation" c ON c.id = r."conversationId"
          LEFT JOIN "ClientSession" s ON s.id = c."clientSessionId"
          LEFT JOIN "Client" cl ON cl.id = s."clientId"
          WHERE r."motivo" = 'tarjeta' AND r."productId" IS NOT NULL
            AND r."createdAt" >= ${r.inicio} AND r."createdAt" < ${r.fin}
            AND ${NO_EVALUACION}
            AND ${porListaYTipo(f, Prisma.sql`c."priceListNumero"`)}
          GROUP BY 1
        ),
        cotz AS (
          SELECT qi."productId", count(DISTINCT qi."quoteId") AS veces
          FROM "QuoteItem" qi JOIN cot ON cot.id = qi."quoteId"
          WHERE qi."productId" IS NOT NULL
          GROUP BY 1
        )
        SELECT p."referencia", COALESCE(rec.veces, 0) AS recomendado,
               COALESCE(cotz.veces, 0) AS cotizado
        FROM rec FULL JOIN cotz ON cotz."productId" = rec."productId"
        JOIN "Product" p ON p.id = COALESCE(rec."productId", cotz."productId")
        ORDER BY recomendado DESC, cotizado DESC, p."referencia"
        LIMIT ${top}`,
    ]);
    const todos = productos.map((p) => ({
      nombre: p.referencia,
      codigo: p.codigo,
      unidades: numero(p.unidades),
      valorSinIva: numero(p.valor),
      cotizaciones: numero(p.cotizaciones),
    }));
    return {
      porUnidades: [...todos].sort((a, b) => b.unidades - a.unidades).slice(0, top),
      porValor: todos.slice(0, top),
      porCategoria: categorias.map((c) => ({ nombre: c.nombre, valorSinIva: numero(c.valor) })),
      noAtendida: noAtendida.map((n) => ({
        nombre: n.referencia,
        codigo: n.codigo,
        estado: n.estado,
        disponibleDesde: n.disponible_desde ? n.disponible_desde.toISOString().slice(0, 10) : null,
        unidades: numero(n.unidades),
        cotizaciones: numero(n.cotizaciones),
        valorSinIva: numero(n.valor),
      })),
      /** Texto libre del cliente (ADR-043 punto 16): agregado y sin enlace a nadie. */
      sinResultado: busquedas.map((b) => ({
        texto: b.texto,
        veces: numero(b.veces),
        conversaciones: numero(b.conversaciones),
      })),
      recomendadosYCotizados: recomendados.map((x) => ({
        nombre: x.referencia,
        recomendado: numero(x.recomendado),
        cotizado: numero(x.cotizado),
      })),
    };
  }

  /** Sección 5: lo que cuesta la IA (sin filtros: el gasto no es de una lista). */
  private async costos(rango: RangoDias, r: Instantes) {
    const ahora = this.ahora();
    const p = periodos(ahora);
    const [periodo, mes, porAgente, presupuesto, cobrado, sinPrecio] = await Promise.all([
      this.bd.usageEvent.aggregate({
        where: { createdAt: { gte: r.inicio, lt: r.fin } },
        _sum: { costoUsd: true },
      }),
      this.bd.usageEvent.aggregate({
        where: { createdAt: { gte: p.inicioMes, lt: p.finMes } },
        _sum: { costoUsd: true },
      }),
      this.bd.usageEvent.groupBy({
        by: ['agente'],
        where: { createdAt: { gte: r.inicio, lt: r.fin } },
        _sum: { costoUsd: true },
      }),
      this.bd.budgetConfig.findUnique({
        where: { id: 1 },
        select: { topeMensualUsd: true, accionAlTope: true },
      }),
      cobradoDelRango(this.bd, rango),
      modelosSinPrecio(this.bd, ahora),
    ]);
    const mesUsd = numero(mes._sum.costoUsd);
    const proyeccion = proyectarMes(mesUsd, p);
    const tope = presupuesto ? numero(presupuesto.topeMensualUsd) : null;
    // El día del mes en que el ritmo de hoy llegaría al tope, si llega antes de que acabe.
    const ritmoDiario = p.transcurrido > 0 ? mesUsd / (p.transcurrido * p.diasDelMes) : 0;
    const diaTope =
      tope && ritmoDiario > 0 && proyeccion !== null && proyeccion > tope
        ? Math.min(p.diasDelMes, Math.ceil(tope / ritmoDiario))
        : null;
    return {
      periodoUsd: numero(periodo._sum.costoUsd),
      mes: p.mes,
      mesUsd,
      proyeccionMesUsd: proyeccion,
      topeMensualUsd: tope,
      accionAlTope: presupuesto?.accionAlTope ?? null,
      usadoPct: tope ? porcentajeUsado(mesUsd, tope) : null,
      diaTope,
      porAgente: Object.values(AgenteIA)
        .map((agente) => ({
          agente,
          usd: numero(porAgente.find((a) => a.agente === agente)?._sum.costoUsd),
        }))
        .sort((a, b) => b.usd - a.usd),
      /** Lo que cobraron los proveedores en el periodo, leído de su cuenta (ADR-046). */
      cobrado,
      /** Modelos en uso sin precio: su gasto se mide en 0 y las cifras de arriba no lo cuentan. */
      sinPrecio: sinPrecio.map(({ proveedor, modelo }) => ({ proveedor, modelo })),
    };
  }

  /** Sección 6: el cupo de Brevo de hoy y los correos del periodo, por tipo (ADR-044). */
  private async correo(r: Instantes) {
    const p = periodos(this.ahora());
    const hoy = new Date(`${p.hoy}T00:00:00Z`);
    const [cupo, hoyPorTipo, periodo, porDia, fallidos] = await Promise.all([
      this.bd.emailQuota.findUnique({ where: { dia: hoy } }),
      this.bd.emailSent.groupBy({
        by: ['tipo'],
        where: { ok: true, createdAt: { gte: p.inicioHoy, lt: p.finHoy } },
        _sum: { destinatarios: true },
      }),
      this.bd.emailSent.groupBy({
        by: ['tipo'],
        where: { ok: true, createdAt: { gte: r.inicio, lt: r.fin } },
        _sum: { destinatarios: true },
      }),
      this.bd.$queryRaw<{ dia: Date; correos: bigint }[]>`
        SELECT date_trunc('day', ${enColombia(Prisma.sql`"createdAt"`)}) AS dia,
               sum("destinatarios") AS correos
        FROM "EmailSent"
        WHERE "ok" AND "createdAt" >= ${r.inicio} AND "createdAt" < ${r.fin}
        GROUP BY 1 ORDER BY correos DESC, dia LIMIT 1`,
      this.bd.emailSent.count({
        where: { ok: false, createdAt: { gte: r.inicio, lt: r.fin } },
      }),
    ]);
    const tipos = (grupos: { tipo: TipoCorreo; _sum: { destinatarios: number | null } }[]) =>
      Object.fromEntries(grupos.map((g) => [g.tipo, g._sum.destinatarios ?? 0])) as Partial<
        Record<TipoCorreo, number>
      >;
    const total = (grupos: { _sum: { destinatarios: number | null } }[]) =>
      grupos.reduce((suma, g) => suma + (g._sum.destinatarios ?? 0), 0);
    const mayor = porDia[0];
    const enviadosHoy = total(hoyPorTipo);
    return {
      cupoDiario: cupo?.cupo ?? CUPO_DIARIO_CORREOS,
      avisoPct: PCT_AVISO_CUPO_CORREOS,
      /**
       * La lectura de Brevo de hoy, o `null` si no hay clave o aún no se leyó. `usados` es el mayor
       * entre lo que descontó Brevo y lo que anotó el sistema: el saldo del plan gratis no bajó con
       * los correos por SMTP (2026-12-17). `segun` dice de dónde salió el número.
       */
      hoy: cupo
        ? (() => {
            const deBrevo = cupo.cupo - cupo.restantes;
            const usados = Math.max(deBrevo, enviadosHoy);
            return {
              usados,
              restantes: Math.max(0, cupo.cupo - usados),
              leidoAt: cupo.leidoAt,
              avisado: cupo.avisadoAt !== null,
              segun: deBrevo >= enviadosHoy ? ('BREVO' as const) : ('SISTEMA' as const),
            };
          })()
        : null,
      hoyPorTipo: tipos(hoyPorTipo),
      hoyEnviados: enviadosHoy,
      periodoPorTipo: tipos(periodo),
      periodoEnviados: total(periodo),
      diaConMas: mayor
        ? { dia: mayor.dia.toISOString().slice(0, 10), correos: numero(mayor.correos) }
        : null,
      fallidos,
    };
  }

  /** Sección 7: calificaciones, evaluador, cotizaciones por confirmar y horario. */
  private async atencion(r: Instantes, f: FiltroTablero) {
    const [calificaciones, evaluador, porConfirmar, horas] = await Promise.all([
      this.bd.$queryRaw<{ utiles: bigint; total: bigint }[]>`
        SELECT count(*) FILTER (WHERE fb."valor" = 'UP') AS utiles, count(*) AS total
        FROM "Feedback" fb
        JOIN "Conversation" c ON c.id = fb."conversationId"
        LEFT JOIN "ClientSession" s ON s.id = c."clientSessionId"
        LEFT JOIN "Client" cl ON cl.id = s."clientId"
        WHERE fb."createdAt" >= ${r.inicio} AND fb."createdAt" < ${r.fin}
          AND ${NO_EVALUACION}
          AND ${porListaYTipo(f, Prisma.sql`c."priceListNumero"`)}`,
      this.bd.$queryRaw<{ promedio: unknown; calificadas: bigint }[]>`
        SELECT avg(ev."puntaje") AS promedio, count(*) AS calificadas
        FROM "ConversationEval" ev
        JOIN "Conversation" c ON c.id = ev."conversationId"
        LEFT JOIN "ClientSession" s ON s.id = c."clientSessionId"
        LEFT JOIN "Client" cl ON cl.id = s."clientId"
        WHERE ev."puntaje" IS NOT NULL
          AND ev."calificadaAt" >= ${r.inicio} AND ev."calificadaAt" < ${r.fin}
          AND ${NO_EVALUACION}
          AND ${porListaYTipo(f, Prisma.sql`c."priceListNumero"`)}`,
      this.bd.$queryRaw<{ conversaciones: bigint }[]>`
        WITH ${cotizacionesDel(r, f)}
        SELECT count(DISTINCT COALESCE(cot."conversationId", cot.id)) AS conversaciones
        FROM cot
        WHERE EXISTS (SELECT 1 FROM "QuoteItem" qi
                      WHERE qi."quoteId" = cot.id AND qi."motivoConfirmacion" IS NOT NULL)`,
      this.bd.$queryRaw<{ dia: number; hora: number; conversaciones: bigint }[]>`
        WITH ${conversacionesDel(r, f)}
        SELECT extract(isodow FROM ${enColombia(Prisma.sql`c."createdAt"`)})::int AS dia,
               extract(hour FROM ${enColombia(Prisma.sql`c."createdAt"`)})::int AS hora,
               count(*) AS conversaciones
        FROM conv JOIN "Conversation" c ON c.id = conv.id
        GROUP BY 1, 2`,
    ]);
    const cal = calificaciones[0];
    const ev = evaluador[0];
    const total = numero(cal?.total);
    // Lunes (1) a domingo (7) por 24 horas, en la hora de Colombia.
    const mapa = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
    for (const h of horas) {
      const fila = mapa[h.dia - 1];
      if (fila) fila[h.hora] = numero(h.conversaciones);
    }
    return {
      calificaciones: total,
      utilesPct: total ? Math.round((numero(cal?.utiles) / total) * 1000) / 10 : null,
      utiles: numero(cal?.utiles),
      /** Promedio del evaluador en la escala de 0 a 5 (el puntaje se guarda de 0 a 100). */
      evaluadorDe5: numero(ev?.calificadas) ? Math.round(numero(ev?.promedio) / 2) / 10 : null,
      calificadasEvaluador: numero(ev?.calificadas),
      conversacionesPorConfirmar: numero(porConfirmar[0]?.conversaciones),
      mapaHorario: mapa,
    };
  }

  /**
   * Secciones 2 y 3, con nombres (el usuario asume el riesgo legal, B94 punto 21): las listas de
   * clientes potenciales y los mejores clientes con su grupo, más la tasa de cierre.
   */
  clientes(periodo: PeriodoTablero, f: FiltroTablero, diasSinVolver: number) {
    return this.semaforo.con(() => this.calcularClientes(periodo, f, diasSinVolver));
  }

  private async calcularClientes(periodo: PeriodoTablero, f: FiltroTablero, diasSinVolver: number) {
    const seguimiento = conSeguimiento(this.seguimiento);
    const ahora = this.ahora();
    const r = instantesDelRango(periodo.rango);
    const limite = UMBRALES_TABLERO.filasPorLista;
    const hace = (dias: number) => new Date(ahora.getTime() - dias * DIA_MS);
    const [llamar, nuevos, sinCotizar, noVuelven, pidieron, mejores, cierre] = await Promise.all([
      this.bd.$queryRaw<
        {
          cliente_id: string;
          nombre: string;
          tipo: string;
          es_prueba: boolean;
          lista: number;
          cotizacion_id: string;
          numero: number;
          total: bigint;
          fecha: Date;
        }[]
      >`
        SELECT DISTINCT ON (cl.id) cl.id AS cliente_id, cl."nombre", cl."tipo"::text AS tipo, cl."esPrueba" AS es_prueba,
               q."priceListNumero" AS lista, q.id AS cotizacion_id, q."numero", q."total",
               q."createdAt" AS fecha
        FROM "Quote" q
        JOIN "Client" cl ON cl.id = q."clientId"
        LEFT JOIN "ClientSession" s ON s.id = q."sessionId"
        WHERE q."createdAt" >= ${hace(UMBRALES_TABLERO.diasParaLlamar)}
          AND ${NO_EVALUACION}
          AND ${seguimiento}
          AND ${porListaYTipo(f, Prisma.sql`q."priceListNumero"`)}
        ORDER BY cl.id, q."total" DESC`,
      this.bd.$queryRaw<
        {
          cliente_id: string;
          nombre: string;
          tipo: string;
          es_prueba: boolean;
          lista: number;
          cotizaciones: bigint;
          fecha: Date;
        }[]
      >`
        SELECT cl.id AS cliente_id, cl."nombre", cl."tipo"::text AS tipo, cl."esPrueba" AS es_prueba, pl."numero" AS lista,
               (SELECT count(*) FROM "Quote" q WHERE q."clientId" = cl.id) AS cotizaciones,
               cl."createdAt" AS fecha
        FROM "Client" cl JOIN "PriceList" pl ON pl.id = cl."priceListId"
        WHERE cl."origen" = 'REGISTRO'
          AND cl."createdAt" >= ${r.inicio} AND cl."createdAt" < ${r.fin}
          AND ${seguimiento}
          AND ${porListaYTipo(f, Prisma.sql`pl."numero"`)}
        ORDER BY cl."createdAt" DESC
        LIMIT ${limite}`,
      this.bd.$queryRaw<
        {
          cliente_id: string;
          nombre: string;
          tipo: string;
          es_prueba: boolean;
          lista: number;
          lineas: string;
          valor: unknown;
          fecha: Date;
          conversacion_id: string | null;
        }[]
      >`
        SELECT cl.id AS cliente_id, cl."nombre", cl."tipo"::text AS tipo, cl."esPrueba" AS es_prueba, pl."numero" AS lista,
               string_agg(ci."cantidad" || ' ' || COALESCE(p."referencia", b."nombre", ''), ', '
                 ORDER BY ci."cantidad" DESC) AS lineas,
               sum(ci."cantidad"::bigint * COALESCE(pli."precio", 0)) AS valor,
               s."ultimoUsoAt" AS fecha,
               (SELECT c.id FROM "Conversation" c WHERE c."clientSessionId" = s.id
                ORDER BY c."updatedAt" DESC LIMIT 1) AS conversacion_id
        FROM "ClientSession" s
        JOIN "Client" cl ON cl.id = s."clientId"
        JOIN "PriceList" pl ON pl.id = s."priceListId"
        JOIN "CartItem" ci ON ci."sessionId" = s.id
        LEFT JOIN "Product" p ON p.id = ci."productId"
        LEFT JOIN "ProductBundle" b ON b.id = ci."bundleId"
        LEFT JOIN "PriceListItem" pli ON pli."priceListId" = s."priceListId"
          AND (pli."productId" = ci."productId" OR pli."bundleId" = ci."bundleId")
        WHERE s."ultimoUsoAt" >= ${r.inicio} AND s."ultimoUsoAt" < ${r.fin}
          AND ${NO_EVALUACION}
          AND ${seguimiento}
          AND NOT EXISTS (SELECT 1 FROM "Quote" q WHERE q."sessionId" = s.id)
          -- Las líneas que el cliente ya no ve (como LINEA_OCULTA del carrito) no cuentan.
          AND (ci."productId" IS NULL OR p."activo")
          AND (ci."bundleId" IS NULL OR (
            EXISTS (SELECT 1 FROM "BundleItem" bi WHERE bi."bundleId" = ci."bundleId")
            AND NOT EXISTS (
              SELECT 1 FROM "BundleItem" bi JOIN "Product" bp ON bp.id = bi."productId"
              WHERE bi."bundleId" = ci."bundleId" AND NOT bp."activo")))
          AND ${porListaYTipo(f, Prisma.sql`pl."numero"`)}
        GROUP BY cl.id, cl."nombre", cl."tipo", cl."esPrueba", pl."numero", s.id, s."ultimoUsoAt"
        ORDER BY valor DESC
        LIMIT ${limite}`,
      this.bd.$queryRaw<
        {
          cliente_id: string;
          nombre: string;
          tipo: string;
          es_prueba: boolean;
          lista: number;
          ultima_vez: Date;
          ultima_cotizacion: Date | null;
          cotizo_al_final: boolean;
          valor: unknown;
        }[]
      >`
        WITH uso AS (
          SELECT s."clientId", max(s."ultimoUsoAt") AS ultima_vez
          FROM "ClientSession" s
          WHERE s."clientId" IS NOT NULL AND ${NO_EVALUACION}
          GROUP BY 1
        )
        SELECT cl.id AS cliente_id, cl."nombre", cl."tipo"::text AS tipo, cl."esPrueba" AS es_prueba, pl."numero" AS lista,
               uso.ultima_vez,
               (SELECT max(q."createdAt") FROM "Quote" q WHERE q."clientId" = cl.id) AS ultima_cotizacion,
               EXISTS (SELECT 1 FROM "Quote" q WHERE q."clientId" = cl.id
                       AND q."createdAt" >= uso.ultima_vez - interval '1 day') AS cotizo_al_final,
               (SELECT COALESCE(sum(q."subtotal"), 0) FROM "Quote" q WHERE q."clientId" = cl.id) AS valor
        FROM uso
        JOIN "Client" cl ON cl.id = uso."clientId"
        JOIN "PriceList" pl ON pl.id = cl."priceListId"
        WHERE uso.ultima_vez < ${hace(diasSinVolver)}
          AND cl."activo"
          AND ${seguimiento}
          AND ${porListaYTipo(f, Prisma.sql`pl."numero"`)}
        ORDER BY valor DESC, uso.ultima_vez
        LIMIT ${limite}`,
      this.bd.$queryRaw<
        {
          cliente_id: string | null;
          nombre: string | null;
          tipo: string | null;
          es_prueba: boolean | null;
          lista: number | null;
          momento: Date;
          valor: unknown;
          conversacion_id: string | null;
          cotizacion_id: string | null;
          cotizacion_numero: number | null;
        }[]
      >`
        SELECT cl.id AS cliente_id, cl."nombre", cl."tipo"::text AS tipo, cl."esPrueba" AS es_prueba, pl."numero" AS lista,
               k."createdAt" AS momento, k."valorCarrito" AS valor,
               -- Sin nombre, tampoco la conversación: llevaría a quién es.
               CASE WHEN k."clientId" IS NOT NULL AND cl.id IS NULL THEN NULL
                    ELSE k."conversationId" END AS conversacion_id,
               q.id AS cotizacion_id, q."numero" AS cotizacion_numero
        FROM "ContactClick" k
        LEFT JOIN "Conversation" c ON c.id = k."conversationId"
        -- Quien no puede salir con nombre queda como «Sin identificar».
        LEFT JOIN "Client" cl ON cl.id = k."clientId" AND ${seguimiento}
          AND ${desdeSeguimiento(this.seguimiento, Prisma.sql`k."createdAt"`)}
        LEFT JOIN "PriceList" pl ON pl.id = cl."priceListId"
        LEFT JOIN LATERAL (
          SELECT q.id, q."numero" FROM "Quote" q
          WHERE cl.id IS NOT NULL AND q."clientId" = cl.id AND q."createdAt" >= k."createdAt"
          ORDER BY q."createdAt" LIMIT 1
        ) q ON true
        WHERE k."createdAt" >= ${r.inicio} AND k."createdAt" < ${r.fin}
          AND ${porListaYTipo(f, Prisma.sql`COALESCE(c."priceListNumero", pl."numero")`)}
        ORDER BY k."createdAt" DESC
        LIMIT ${limite}`,
      this.bd.$queryRaw<
        {
          cliente_id: string;
          nombre: string;
          tipo: string;
          es_prueba: boolean;
          lista: number;
          valor_total: unknown;
          cotizaciones_total: bigint;
          valor_reciente: unknown;
          cotizaciones_recientes: bigint;
          primera: Date;
          ultima: Date;
        }[]
      >`
        SELECT cl.id AS cliente_id, cl."nombre", cl."tipo"::text AS tipo, cl."esPrueba" AS es_prueba, pl."numero" AS lista,
               sum(q."subtotal") AS valor_total, count(*) AS cotizaciones_total,
               COALESCE(sum(q."subtotal") FILTER (WHERE q."createdAt" >= ${hace(REGLAS_GRUPOS.diasRecientes)}), 0)
                 AS valor_reciente,
               count(*) FILTER (WHERE q."createdAt" >= ${hace(REGLAS_GRUPOS.diasRecientes)})
                 AS cotizaciones_recientes,
               min(q."createdAt") AS primera, max(q."createdAt") AS ultima
        FROM "Quote" q
        JOIN "Client" cl ON cl.id = q."clientId"
        JOIN "PriceList" pl ON pl.id = cl."priceListId"
        LEFT JOIN "ClientSession" s ON s.id = q."sessionId"
        WHERE ${NO_EVALUACION}
          AND ${seguimiento}
          AND ${porListaYTipo(f, Prisma.sql`pl."numero"`)}
        GROUP BY cl.id, cl."nombre", cl."tipo", cl."esPrueba", pl."numero"`,
      this.bd.$queryRaw<{ estado: string | null; cotizaciones: bigint }[]>`
        WITH ${cotizacionesDel(r, f)}
        SELECT q."ventaEstado"::text AS estado, count(*) AS cotizaciones
        FROM cot JOIN "Quote" q ON q.id = cot.id
        GROUP BY 1`,
    ]);

    const dias = (fecha: Date) => Math.floor((ahora.getTime() - fecha.getTime()) / DIA_MS);
    const base = mejores.map((m) => ({
      valorTotal: numero(m.valor_total),
      cotizacionesTotal: numero(m.cotizaciones_total),
      valorReciente: numero(m.valor_reciente),
      cotizacionesRecientes: numero(m.cotizaciones_recientes),
      diasDesdePrimera: dias(m.primera),
      diasDesdeUltima: dias(m.ultima),
    }));
    const grupos = agrupar(base);
    const vistos: Record<Grupo, number> = { ALTO: 0, RIESGO: 0, NUEVO: 0, OCASIONAL: 0 };
    const porEstado = Object.fromEntries(
      cierre.map((c) => [c.estado ?? 'SIN_MARCAR', numero(c.cotizaciones)]),
    );
    const ganadas = porEstado['GANADA'] ?? 0;
    const perdidas = porEstado['PERDIDA'] ?? 0;
    const cliente = (c: {
      cliente_id: string;
      nombre: string;
      tipo: string;
      lista: number;
      es_prueba: boolean;
    }) => ({
      id: c.cliente_id,
      nombre: c.nombre,
      tipo: c.tipo,
      lista: c.lista,
      /** Dato ficticio del piloto: el panel lo marca para que comercial no lo llame. */
      esPrueba: c.es_prueba,
    });

    return {
      generadoAt: ahora,
      periodo: periodo.rango,
      filtros: f,
      diasSinVolver,
      potenciales: {
        llamar: llamar
          .sort((a, b) => Number(b.total - a.total))
          .slice(0, limite)
          .map((c) => ({
            cliente: cliente(c),
            cotizacionId: c.cotizacion_id,
            numero: c.numero,
            totalConIva: numero(c.total),
            fecha: c.fecha,
          })),
        nuevos: nuevos.map((c) => ({
          cliente: cliente(c),
          cotizaciones: numero(c.cotizaciones),
          fecha: c.fecha,
        })),
        sinCotizar: sinCotizar.map((c) => ({
          cliente: cliente(c),
          lineas: c.lineas,
          valorSinIva: numero(c.valor),
          fecha: c.fecha,
          conversacionId: c.conversacion_id,
        })),
        noVuelven: noVuelven.map((c) => ({
          cliente: cliente(c),
          ultimaVez: c.ultima_vez,
          cotizoAlFinal: c.cotizo_al_final,
          valorSinIva: numero(c.valor),
          diasSinVolver: dias(c.ultima_vez),
          diasDesdeUltimaCotizacion: c.ultima_cotizacion ? dias(c.ultima_cotizacion) : null,
        })),
        pidieronAsesor: pidieron.map((c) => ({
          cliente:
            c.cliente_id && c.nombre && c.tipo && c.lista !== null
              ? cliente({
                  cliente_id: c.cliente_id,
                  nombre: c.nombre,
                  tipo: c.tipo,
                  lista: c.lista,
                  es_prueba: c.es_prueba === true,
                })
              : null,
          momento: c.momento,
          carritoSinIva: numero(c.valor),
          conversacionId: c.conversacion_id,
          cotizacion: c.cotizacion_id ? { id: c.cotizacion_id, numero: c.cotizacion_numero } : null,
        })),
      },
      /** Cuántos hay en cada grupo, de todos (la lista va cortada por grupo). */
      grupos: Object.fromEntries(
        (['ALTO', 'RIESGO', 'NUEVO', 'OCASIONAL'] as const).map((g) => [
          g,
          grupos.filter((x) => x === g).length,
        ]),
      ) as Record<Grupo, number>,
      mejores: mejores
        .map((m, i) => ({
          cliente: cliente(m),
          valorSinIva: numero(m.valor_total),
          cotizaciones: numero(m.cotizaciones_total),
          ticketPromedio: Math.round(
            numero(m.valor_total) / Math.max(1, numero(m.cotizaciones_total)),
          ),
          ultima: m.ultima,
          grupo: grupos[i] as Grupo,
        }))
        .sort((a, b) => b.valorSinIva - a.valorSinIva)
        // Hasta 200 de cada grupo: un corte general dejaría sin «Nuevos» ni «Ocasionales».
        .filter((m) => (vistos[m.grupo] += 1) <= MEJORES_POR_GRUPO),
      cierre: {
        ganadas,
        perdidas,
        enSeguimiento: porEstado['EN_SEGUIMIENTO'] ?? 0,
        sinMarcar: porEstado['SIN_MARCAR'] ?? 0,
        tasaPct:
          ganadas + perdidas ? Math.round((ganadas / (ganadas + perdidas)) * 1000) / 10 : null,
      },
      reglas: REGLAS_GRUPOS,
    };
  }
}
