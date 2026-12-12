import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { AgenteIA, ProveedorIA } from '@interoffice/db';
import { z } from 'zod';
import { type Actor, ActorAdmin, Reautenticacion } from '../auth-admin/guardia.js';
import { pipeId, textoLargo } from '../comun/esquemas.js';
import { ValidacionZod } from '../comun/validacion.js';
import { AgentesService } from './agentes.service.js';
import { ClavesService } from './claves.service.js';
import { PromptsService } from './prompts.service.js';

/**
 * Una clave de API: caracteres ASCII visibles, sin espacios. Los proveedores las dan de 30 a
 * 200 caracteres; el rango deja margen sin aceptar un texto cualquiera. El mensaje no la repite.
 */
export const CLAVE_API = /^[\x21-\x7E]{20,300}$/;
/** El nombre del modelo como lo da el proveedor (p. ej. `gpt-5-mini`, `models/gemini-3-pro`). */
export const NOMBRE_MODELO = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}$/;
/** Tope de tokens de respuesta por llamada; el gateway (fase 5) aplica además el presupuesto. */
export const MAX_TOKENS = 128_000;
/** Tope del texto de un prompt: el cuerpo de una solicitud no pasa de 64 KiB (app.ts). */
export const MAX_PROMPT = 30_000;

const proveedor = z.enum(ProveedorIA);
const agente = z.enum(AgenteIA);

const esquemaClave = z.strictObject({
  proveedor,
  clave: z.string().regex(CLAVE_API, {
    message: 'La clave debe tener de 20 a 300 caracteres, sin espacios. Cópiela de nuevo.',
  }),
});
const esquemaAgente = z.strictObject({
  proveedor,
  modelo: z.string().regex(NOMBRE_MODELO, {
    message: 'Escriba el nombre del modelo como lo da el proveedor, sin espacios.',
  }),
  temperatura: z.number().min(0).max(2),
  maxTokens: z.number().int().min(1).max(MAX_TOKENS),
});
const esquemaPromptNuevo = z.strictObject({ agente, contenido: textoLargo(MAX_PROMPT) });
const esquemaPromptEdicion = z.strictObject({ contenido: textoLargo(MAX_PROMPT) });
const esquemaFiltroPrompts = z.strictObject({ agente });

/** Claves de los proveedores de IA (tarea 4.4). Ninguna respuesta trae la clave. */
@Controller('admin-api/ia/claves')
export class ClavesController {
  constructor(@Inject(ClavesService) private readonly claves: ClavesService) {}

  @Get()
  listar() {
    return this.claves.listar();
  }

  /** Registra o reemplaza la clave de un proveedor (docs/03 §4: exige reautenticación). */
  @Post()
  @Reautenticacion()
  registrar(
    @Body(new ValidacionZod(esquemaClave)) cuerpo: z.output<typeof esquemaClave>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.claves.registrar(cuerpo.proveedor, cuerpo.clave, actor);
  }

  @Delete(':id')
  @HttpCode(204)
  @Reautenticacion()
  async quitar(@Param('id', pipeId) id: string, @ActorAdmin() actor: Actor): Promise<void> {
    await this.claves.quitar(id, actor);
  }
}

/** Modelo y parámetros de cada agente (tarea 4.4). */
@Controller('admin-api/ia/agentes')
export class AgentesController {
  constructor(@Inject(AgentesService) private readonly agentes: AgentesService) {}

  @Get()
  listar() {
    return this.agentes.listar();
  }

  @Put(':agente')
  configurar(
    @Param('agente', new ValidacionZod(agente)) nombre: AgenteIA,
    @Body(new ValidacionZod(esquemaAgente)) cuerpo: z.output<typeof esquemaAgente>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.agentes.configurar(nombre, cuerpo, actor);
  }
}

/** Prompts versionados por agente (tarea 4.4). */
@Controller('admin-api/ia/prompts')
export class PromptsController {
  constructor(@Inject(PromptsService) private readonly prompts: PromptsService) {}

  @Get()
  listar(
    @Query(new ValidacionZod(esquemaFiltroPrompts)) filtro: z.output<typeof esquemaFiltroPrompts>,
  ) {
    return this.prompts.listar(filtro.agente);
  }

  @Get(':id')
  detalle(@Param('id', pipeId) id: string) {
    return this.prompts.detalle(id);
  }

  @Post()
  crear(
    @Body(new ValidacionZod(esquemaPromptNuevo)) cuerpo: z.output<typeof esquemaPromptNuevo>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.prompts.crear(cuerpo.agente, cuerpo.contenido, actor);
  }

  @Patch(':id')
  editar(
    @Param('id', pipeId) id: string,
    @Body(new ValidacionZod(esquemaPromptEdicion)) cuerpo: z.output<typeof esquemaPromptEdicion>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.prompts.editar(id, cuerpo.contenido, actor);
  }

  @Delete(':id')
  @HttpCode(204)
  async borrar(@Param('id', pipeId) id: string, @ActorAdmin() actor: Actor): Promise<void> {
    await this.prompts.borrar(id, actor);
  }

  /**
   * Activa una versión: cambia lo que la IA dice a los clientes desde la siguiente respuesta.
   * Exige reautenticación, como los cambios de mayor impacto (docs/03 §4).
   */
  @Post(':id/activar')
  @HttpCode(200)
  @Reautenticacion()
  activar(@Param('id', pipeId) id: string, @ActorAdmin() actor: Actor) {
    return this.prompts.activar(id, actor);
  }
}
