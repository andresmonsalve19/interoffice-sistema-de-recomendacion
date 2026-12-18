import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { AccionTope, type ProveedorIA } from '@interoffice/db';
import { MAX_CREDENCIAL } from '@interoffice/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AuthAdminService, type SesionAdmin } from '../auth-admin/auth-admin.service.js';
import { leerToken } from '../auth-admin/galleta.js';
import {
  type Actor,
  ActorAdmin,
  Reautenticacion,
  SesionActual,
  SinActividad,
} from '../auth-admin/guardia.js';
import { ErrorApi } from '../comun/error-api.js';
import { ValidacionZod } from '../comun/validacion.js';
import { esquemaModelo, proveedor as esquemaProveedor } from '../ia/esquemas.js';
import { ConexionCostosService } from './conexion-costos.service.js';
import { atenderFlujo, CupoFlujos } from './flujo.js';
import {
  GastoService,
  OPCIONES_GASTO,
  type OpcionesGasto,
  type PeriodoGasto,
} from './gasto.service.js';
import { periodos, problemaDelRango } from './periodos.js';

/** Tope mensual permitido en dólares. Un valor mayor es casi seguro un error de digitación. */
export const MAX_TOPE_USD = 100_000;

const conDosDecimales = (valor: number) => Math.abs(valor * 100 - Math.round(valor * 100)) < 1e-6;

const esquemaPresupuesto = z.strictObject({
  topeMensualUsd: z
    .number()
    .min(1, { message: 'El tope debe ser de al menos 1 dólar.' })
    .max(MAX_TOPE_USD, { message: 'El tope no puede pasar de 100.000 dólares.' })
    .refine(conDosDecimales, { message: 'Use máximo dos decimales.' }),
  alertasPct: z
    .array(z.number().int().min(1).max(100), {
      message: 'Cada alerta es un porcentaje entero de 1 a 100.',
    })
    .min(1, { message: 'Ponga al menos una alerta.' })
    .max(5, { message: 'Ponga máximo 5 alertas.' })
    .refine((lista) => new Set(lista).size === lista.length, {
      message: 'No repita porcentajes.',
    }),
  accionAlTope: z.enum(AccionTope),
  /**
   * El modelo de `DEGRADAR` (tarea 5.5). `null` lo quita; si no viene, queda el que había. Sin
   * él, al tope la IA se detiene aunque la acción sea `DEGRADAR`.
   */
  economico: esquemaModelo.nullable().optional(),
});

const dia = z.string().max(10).optional();

/** La credencial del gasto real que se pega en el panel (ADR-047). Solo Google lleva la tabla. */
const esquemaConexion = z.strictObject({
  texto: z.string().max(MAX_CREDENCIAL),
  tabla: z.string().max(1200).nullable().optional(),
});

/**
 * El periodo del tablero (etapa 5 del rediseño): `desde` y `hasta` en días de Colombia y, para
 * comparar, `compDesde` y `compHasta`. Sin `desde` ni `hasta`, este mes hasta hoy.
 */
const esquemaConsultaPeriodo = z.strictObject({
  desde: dia,
  hasta: dia,
  compDesde: dia,
  compHasta: dia,
});

/** Tablero de gasto de la IA en vivo, con el presupuesto del mes (tarea 4.5). */
@Controller('admin-api/ia/gasto')
export class GastoController {
  private readonly cupo: CupoFlujos;

  constructor(
    @Inject(GastoService) private readonly gasto: GastoService,
    @Inject(OPCIONES_GASTO) private readonly opciones: OpcionesGasto,
    @Inject(ModuleRef) private readonly modulos: ModuleRef,
    @Inject(ConexionCostosService) private readonly conexion: ConexionCostosService,
  ) {
    this.cupo = new CupoFlujos(opciones);
  }

  @Get()
  resumen(
    @Query(new ValidacionZod(esquemaConsultaPeriodo))
    consulta: z.output<typeof esquemaConsultaPeriodo>,
  ) {
    return this.gasto.resumen(this.periodoDe(consulta));
  }

  /** Lo que cobró cada proveedor en su cuenta en el periodo, frente al cálculo (ADR-046). */
  @Get('proveedores')
  async proveedores(
    @Query(new ValidacionZod(esquemaConsultaPeriodo))
    consulta: z.output<typeof esquemaConsultaPeriodo>,
  ) {
    const real = await this.gasto.realDeProveedores(this.periodoDe(consulta));
    return { ...real, puedeConectar: this.conexion.llavePublica() !== null };
  }

  /**
   * Conecta (o cambia) la lectura del gasto real de un proveedor con la clave que pegó el admin.
   * Se guarda cifrada para `worker-costos` y la respuesta solo trae sus últimos 4 (ADR-047).
   */
  @Put('proveedores/:proveedor/conexion')
  @Reautenticacion()
  conectar(
    @Param('proveedor', new ValidacionZod(esquemaProveedor)) proveedor: ProveedorIA,
    @Body(new ValidacionZod(esquemaConexion)) cuerpo: z.output<typeof esquemaConexion>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.conexion.conectar(proveedor, cuerpo.texto, cuerpo.tabla ?? null, actor);
  }

  @Delete('proveedores/:proveedor/conexion')
  @HttpCode(204)
  @Reautenticacion()
  async desconectar(
    @Param('proveedor', new ValidacionZod(esquemaProveedor)) proveedor: ProveedorIA,
    @ActorAdmin() actor: Actor,
  ): Promise<void> {
    await this.conexion.desconectar(proveedor, actor);
  }

  /** Pide leer ya lo que cobró el proveedor (como mucho, una vez cada 2 minutos). */
  @Post('proveedores/:proveedor/leer')
  @HttpCode(202)
  leerAhora(@Param('proveedor', new ValidacionZod(esquemaProveedor)) proveedor: ProveedorIA) {
    return this.conexion.leerAhora(proveedor);
  }

  /** El periodo pedido, validado en la hora de Colombia; `null` si no se pidió ninguno. */
  private periodoDe(consulta: z.output<typeof esquemaConsultaPeriodo>): PeriodoGasto | null {
    const { desde, hasta, compDesde, compHasta } = consulta;
    if (desde === undefined && hasta === undefined) {
      if (compDesde !== undefined || compHasta !== undefined) {
        throw new ErrorApi(400, 'periodo_invalido', 'Elija el periodo antes de compararlo.');
      }
      return null;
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
    const hoy = periodos(this.opciones.ahora()).hoy;
    const rango = { desde, hasta };
    const comparar =
      compDesde !== undefined && compHasta !== undefined
        ? { desde: compDesde, hasta: compHasta }
        : null;
    const problema =
      problemaDelRango(rango, hoy) ?? (comparar ? problemaDelRango(comparar, hoy) : null);
    if (problema) throw new ErrorApi(400, 'periodo_invalido', problema);
    return { rango, comparar };
  }

  /**
   * El resumen en vivo (SSE). Es una lectura: no lleva token CSRF, pero la guardia exige la
   * sesión y que la solicitud venga del mismo sitio. Ni al abrirlo (`SinActividad`) ni en cada
   * ciclo cuenta como actividad: dejar el tablero abierto no evita que la sesión venza.
   */
  @Get('flujo')
  @SinActividad()
  flujo(
    @Req() peticion: FastifyRequest,
    @Res() respuesta: FastifyReply,
    @SesionActual() sesion: SesionAdmin,
    @Query(new ValidacionZod(esquemaConsultaPeriodo))
    consulta: z.output<typeof esquemaConsultaPeriodo>,
  ): void {
    // Antes de tomar el cupo: un periodo que no sirve responde 400 sin abrir el flujo.
    const periodo = this.periodoDe(consulta);
    const token = leerToken(peticion.headers.cookie);
    if (!token) throw new ErrorApi(401, 'no_autenticado', 'Inicie sesión.');
    const auth = this.modulos.get(AuthAdminService, { strict: false });
    // Si el navegador cortó mientras la guardia revisaba la sesión, no se ocupa un cupo: el
    // aviso de cierre ya pasó y el flujo quedaría abierto sin nadie hasta el límite.
    if (peticion.raw.destroyed || peticion.raw.socket.destroyed) {
      respuesta.hijack();
      respuesta.raw.destroy();
      return;
    }
    if (!this.cupo.tomar(sesion.sesionId)) {
      throw new ErrorApi(
        429,
        'demasiados_flujos',
        'El tablero está abierto en muchas pestañas. Cierre alguna e intente de nuevo.',
      );
    }
    try {
      this.abrir(peticion, respuesta, sesion, token, auth, periodo);
    } catch (error) {
      // `atenderFlujo` suelta el cupo al cerrar; si falla antes de tomar la respuesta, aquí.
      this.cupo.soltar(sesion.sesionId);
      throw error;
    }
  }

  private abrir(
    peticion: FastifyRequest,
    respuesta: FastifyReply,
    sesion: SesionAdmin,
    token: string,
    auth: AuthAdminService,
    periodo: PeriodoGasto | null,
  ): void {
    atenderFlujo(
      peticion,
      respuesta,
      {
        sesionVigente: async () => {
          const vigente = await auth.validarSesion(token, { tocar: false });
          return vigente !== null && vigente.mfa && vigente.sesionId === sesion.sesionId;
        },
        firma: () => this.gasto.firmaCompartida(),
        resumen: (firma) => this.gasto.resumenCompartido(firma, periodo),
        alCerrar: () => this.cupo.soltar(sesion.sesionId),
      },
      this.opciones,
    );
  }

  /** Cambia cuánto se puede gastar al mes y qué pasa al llegar: exige reautenticación. */
  @Put('presupuesto')
  @Reautenticacion()
  guardarPresupuesto(
    @Body(new ValidacionZod(esquemaPresupuesto)) cuerpo: z.output<typeof esquemaPresupuesto>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.gasto.guardarPresupuesto(cuerpo, actor);
  }
}
