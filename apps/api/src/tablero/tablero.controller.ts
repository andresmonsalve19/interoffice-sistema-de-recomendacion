import { Controller, Get, Inject, Query, Res } from '@nestjs/common';
import { TipoCliente } from '@interoffice/db';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { type Actor, ActorAdmin } from '../auth-admin/guardia.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { ErrorApi } from '../comun/error-api.js';
import { ValidacionZod } from '../comun/validacion.js';
import { RELOJ, type Reloj } from '../configuracion.js';
import { periodoPorDefecto } from '../gasto/gasto.service.js';
import { periodos, problemaDelRango } from '../gasto/periodos.js';
import { TIPO_XLSX } from '../importaciones/importaciones.controller.js';
import type { FiltroTablero } from './consultas.js';
import { hojasDelTablero } from './excel.js';
import { DIAS_NO_VUELVEN, type PeriodoTablero, TableroService } from './tablero.service.js';

const dia = z.string().max(10).optional();

/**
 * La consulta del tablero: el periodo en días de Colombia (como Gasto), con qué compararlo, la
 * lista y el tipo de cliente. Sin periodo, este mes hasta hoy frente al mes anterior.
 */
export const esquemaConsultaTablero = z.strictObject({
  desde: dia,
  hasta: dia,
  compDesde: dia,
  compHasta: dia,
  lista: z.enum(['1', '2']).optional(),
  tipo: z.enum(TipoCliente).optional(),
  dias: z.enum(DIAS_NO_VUELVEN.map(String) as [string, ...string[]]).optional(),
});
type ConsultaTablero = z.output<typeof esquemaConsultaTablero>;

/** Tablero del Inicio (etapa 9 del rediseño, ADR-044). Solo lectura. */
@Controller('admin-api/tablero')
export class TableroController {
  constructor(
    @Inject(TableroService) private readonly tablero: TableroService,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
    @Inject(RELOJ) private readonly reloj: Reloj,
  ) {}

  /** Las cifras sin nombres de nadie. */
  @Get()
  resumen(@Query(new ValidacionZod(esquemaConsultaTablero)) consulta: ConsultaTablero) {
    return this.tablero.resumen(this.periodoDe(consulta), filtroDe(consulta));
  }

  /**
   * Clientes potenciales y mejores clientes, con nombres: cada lectura queda en la auditoría
   * (`tablero.clientes_consultados`), como abrir una conversación (ADR-015).
   */
  @Get('clientes')
  async clientes(
    @Query(new ValidacionZod(esquemaConsultaTablero)) consulta: ConsultaTablero,
    @ActorAdmin() actor: Actor,
  ) {
    const periodo = this.periodoDe(consulta);
    const filtro = filtroDe(consulta);
    const datos = await this.tablero.clientes(periodo, filtro, Number(consulta.dias ?? 30));
    await this.auditar('tablero.clientes_consultados', actor, periodo, filtro);
    return datos;
  }

  /** Todas las tablas del periodo en un Excel, con nombres: queda en la auditoría. */
  @Get('excel')
  async excel(
    @Query(new ValidacionZod(esquemaConsultaTablero)) consulta: ConsultaTablero,
    @ActorAdmin() actor: Actor,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const periodo = this.periodoDe(consulta);
    const filtro = filtroDe(consulta);
    const [resumen, clientes] = await Promise.all([
      this.tablero.resumen(periodo, filtro),
      this.tablero.clientes(periodo, filtro, Number(consulta.dias ?? 30)),
    ]);
    const datos = await hojasDelTablero(resumen, clientes);
    await this.auditar('tablero.descargado', actor, periodo, filtro);
    respuesta.header('content-type', TIPO_XLSX);
    respuesta.header(
      'content-disposition',
      `attachment; filename="tablero-${periodo.rango.desde}-a-${periodo.rango.hasta}.xlsx"`,
    );
    respuesta.header('cache-control', 'no-store');
    return Buffer.from(datos);
  }

  private async auditar(
    accion: string,
    actor: Actor,
    periodo: PeriodoTablero,
    filtro: FiltroTablero,
  ) {
    await this.auditoria.registrarCambio({
      actorId: actor.actorId,
      accion,
      entidad: 'Tablero',
      entidadId: null,
      antes: null,
      // Solo el periodo y los filtros: ni nombres ni cifras.
      despues: { ...periodo.rango, lista: filtro.lista, tipo: filtro.tipo },
      ip: actor.ip,
    });
  }

  /** El periodo pedido, validado en la hora de Colombia (las mismas reglas de Gasto). */
  private periodoDe(consulta: ConsultaTablero): PeriodoTablero {
    const { desde, hasta, compDesde, compHasta } = consulta;
    const p = periodos(new Date(this.reloj()));
    if (desde === undefined && hasta === undefined) {
      if (compDesde !== undefined || compHasta !== undefined) {
        throw new ErrorApi(400, 'periodo_invalido', 'Elija el periodo antes de compararlo.');
      }
      return periodoPorDefecto(p);
    }
    if (desde === undefined || hasta === undefined) {
      throw new ErrorApi(400, 'periodo_invalido', 'El periodo necesita el primer y el último día.');
    }
    if ((compDesde === undefined) !== (compHasta === undefined)) {
      throw new ErrorApi(
        400,
        'periodo_invalido',
        'Para comparar hace falta el primer y el último día del otro periodo.',
      );
    }
    const rango = { desde, hasta };
    const comparar =
      compDesde !== undefined && compHasta !== undefined
        ? { desde: compDesde, hasta: compHasta }
        : null;
    const problema =
      problemaDelRango(rango, p.hoy) ?? (comparar ? problemaDelRango(comparar, p.hoy) : null);
    if (problema) throw new ErrorApi(400, 'periodo_invalido', problema);
    return { rango, comparar };
  }
}

function filtroDe(consulta: ConsultaTablero): FiltroTablero {
  return {
    lista: consulta.lista ? Number(consulta.lista) : null,
    tipo: consulta.tipo ?? null,
  };
}
