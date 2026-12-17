import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { type Actor, ActorAdmin, ExigirReautenticacion } from '../auth-admin/guardia.js';
import { ErrorApi } from '../comun/error-api.js';
import { pipeId } from '../comun/esquemas.js';
import { ValidacionZod } from '../comun/validacion.js';
import {
  esquemaFiltroImportaciones,
  esquemaSubida,
  esquemaTipoPlantilla,
  type FiltroImportaciones,
  type Subida,
} from './importaciones.esquemas.js';
import { ImportacionesService } from './importaciones.service.js';

/** Ruta que acepta un .xlsx como cuerpo (app.ts registra el lector solo para ella). */
export const RUTA_SUBIDA_IMPORTACION = '/admin-api/importaciones';
/** Content-Type de un .xlsx. */
export const TIPO_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Importación masiva por Excel (tarea 3.5, ADR-009). La subida manda el .xlsx tal cual como
 * cuerpo (máx. 10 MB), con el tipo, el modo, la lista y el nombre del archivo en la query.
 * Responde 202: el análisis corre en el worker y el panel consulta el detalle hasta ver la
 * vista previa. Aplicar también es asíncrono y pide reautenticación salvo el stock en upsert
 * (`pideReautenticacion`).
 */
@Controller('admin-api/importaciones')
export class ImportacionesController {
  constructor(@Inject(ImportacionesService) private readonly importaciones: ImportacionesService) {}

  @Post()
  @HttpCode(202)
  subir(
    @Query(new ValidacionZod(esquemaSubida)) subida: Subida,
    @Body() datos: unknown,
    @ActorAdmin() actor: Actor,
  ) {
    if (!Buffer.isBuffer(datos)) {
      throw new ErrorApi(415, 'tipo_no_admitido', 'Envíe el archivo como Excel (.xlsx).');
    }
    return this.importaciones.subir(subida, datos, actor);
  }

  @Get()
  listar(@Query(new ValidacionZod(esquemaFiltroImportaciones)) filtro: FiltroImportaciones) {
    return this.importaciones.listar(filtro);
  }

  /** Plantilla vacía para llenar (clientes, stock o lista de precios). */
  /** Tamaño máximo del archivo y vigencia de la vista previa (Configuración). */
  @Get('limites')
  limites() {
    return this.importaciones.limites();
  }

  @Get('plantillas/:tipo')
  async plantilla(
    @Param('tipo', new ValidacionZod(esquemaTipoPlantilla)) tipo: 'clientes' | 'stock' | 'lista',
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    const { nombre, datos } = await this.importaciones.plantilla(tipo);
    respuesta.header('content-type', TIPO_XLSX);
    respuesta.header('content-disposition', `attachment; filename="${nombre}"`);
    return datos;
  }

  @Get(':id')
  detalle(@Param('id', pipeId) id: string) {
    return this.importaciones.detalle(id);
  }

  @Post(':id/aplicar')
  @HttpCode(202)
  aplicar(
    @Param('id', pipeId) id: string,
    @ActorAdmin() actor: Actor,
    @ExigirReautenticacion() exigirReautenticacion: () => void,
  ) {
    return this.importaciones.aplicar(id, actor, exigirReautenticacion);
  }

  @Post(':id/cancelar')
  @HttpCode(204)
  async cancelar(@Param('id', pipeId) id: string, @ActorAdmin() actor: Actor) {
    await this.importaciones.cancelar(id, actor);
  }
}
