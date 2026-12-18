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
  Logger,
  Query,
} from '@nestjs/common';
import { esModeloValido } from '@interoffice/ai';
import { AgenteIA, EstadoPropuesta } from '@interoffice/db';
import { z } from 'zod';
import {
  type Actor,
  ActorAdmin,
  ExigirReautenticacion,
  Reautenticacion,
} from '../auth-admin/guardia.js';
import { pipeId, textoLargo } from '../comun/esquemas.js';
import { ValidacionZod } from '../comun/validacion.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { ErrorApi } from '../comun/error-api.js';
import { AgentesService } from './agentes.service.js';
import { ClavesService } from './claves.service.js';
import { CLAVE_API, esquemaModelo, MENSAJE_MODELO, proveedor } from './esquemas.js';
import { GatewayIaService, type ResultadoPrueba } from './gateway.service.js';
import { PreciosService } from './precios.service.js';
import { PropuestasService } from './propuestas.service.js';
import { PromptsService } from './prompts.service.js';

/** Espera entre dos pruebas del mismo agente desde el panel. */
export const ESPERA_PRUEBA_MS = 10_000;
/**
 * Pruebas por hora entre todos los agentes: cada una cuesta tokens y una sesión robada no
 * debe poder gastar sin techo (docs/03 §23). En memoria: la API corre en una sola instancia.
 */
export const PRUEBAS_POR_HORA = 30;
const HORA = 3_600_000;
/** Tope de tokens de respuesta por llamada; el gateway (fase 5) aplica además el presupuesto. */
export const MAX_TOKENS = 128_000;
/** Tope del texto de un prompt, en caracteres y en bytes: el cuerpo no pasa de 64 KiB (app.ts). */
export const MAX_PROMPT = 30_000;
export const MAX_PROMPT_BYTES = 60_000;
/**
 * Formas de las claves de API de los proveedores. Un prompt no debe llevar una: los clientes
 * pueden pedirle a la IA que repita sus instrucciones (OWASP LLM07).
 */
export const CLAVE_EN_TEXTO = /(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{30,})/;

const contenidoPrompt = textoLargo(MAX_PROMPT)
  .refine((texto) => Buffer.byteLength(texto, 'utf8') <= MAX_PROMPT_BYTES, {
    message: 'El texto es demasiado largo: recórtelo (tiene muchos símbolos o emojis).',
  })
  .refine((texto) => !CLAVE_EN_TEXTO.test(texto), {
    message: 'El texto parece incluir una clave de API. Quítela: la IA podría repetirla.',
  });

const agente = z.enum(AgenteIA);

const esquemaClave = z.strictObject({
  proveedor,
  clave: z.string().regex(CLAVE_API, {
    message: 'La clave debe tener de 20 a 300 caracteres, sin espacios. Cópiela de nuevo.',
  }),
});
const esquemaPrueba = z.strictObject({ modelo: z.literal('economico').optional() });
const esquemaAgente = z
  .strictObject({
    proveedor,
    modelo: z.string().max(100),
    temperatura: z.number().min(0).max(2),
    maxTokens: z.number().int().min(1).max(MAX_TOKENS),
    /** Modelo que el gateway usa si el principal falla (tarea 5.1), o `null`. */
    respaldo: esquemaModelo.nullable(),
  })
  .refine((datos) => esModeloValido(datos.proveedor, datos.modelo), {
    path: ['modelo'],
    message: MENSAJE_MODELO,
  })
  .refine(
    (datos) =>
      !datos.respaldo ||
      datos.respaldo.proveedor !== datos.proveedor ||
      datos.respaldo.modelo !== datos.modelo,
    { path: ['respaldo', 'modelo'], message: 'El respaldo debe ser otro modelo.' },
  );
/** Un precio por millón de tokens: de 0 a 10.000 dólares, con hasta 6 decimales (la columna). */
const precioUsd = z
  .number({ message: 'Escriba el precio en dólares por millón de tokens.' })
  .min(0, { message: 'El precio no puede ser negativo.' })
  .max(10_000, { message: 'El precio no puede pasar de 10.000 dólares por millón de tokens.' })
  .refine((valor) => Math.abs(valor * 1e6 - Math.round(valor * 1e6)) < 1e-3, {
    message: 'Use máximo seis decimales.',
  });
const esquemaPrecio = z
  .strictObject({
    proveedor,
    modelo: z.string().max(100),
    usdPorMTokIn: precioUsd,
    usdPorMTokOut: precioUsd,
    usdPorMTokCacheLectura: precioUsd.nullable(),
    usdPorMTokCacheEscritura: precioUsd.nullable(),
    vigenteDesde: z.iso
      .datetime({ offset: true, message: 'Escriba la fecha y la hora de vigencia.' })
      .transform((texto) => new Date(texto))
      .optional(),
  })
  .refine((datos) => esModeloValido(datos.proveedor, datos.modelo), {
    path: ['modelo'],
    message: MENSAJE_MODELO,
  });
/** El sugerido que vio el admin: los cuatro valores en una línea (`0.75|4.5|0.075|`). */
const esquemaDescarte = z
  .strictObject({
    proveedor,
    modelo: z.string().max(100),
    huella: z.string().regex(/^[0-9.]{1,30}\|[0-9.]{1,30}\|[0-9.]{0,30}\|[0-9.]{0,30}$/),
  })
  .refine((datos) => esModeloValido(datos.proveedor, datos.modelo), {
    path: ['modelo'],
    message: MENSAJE_MODELO,
  });
const esquemaModelos = z.strictObject({ proveedor });
const esquemaPromptNuevo = z.strictObject({ agente, contenido: contenidoPrompt });
const esquemaPromptEdicion = z.strictObject({ contenido: contenidoPrompt });
/** La huella del texto que vio quien activa: si el borrador cambió después, no se activa. */
const esquemaActivar = z.strictObject({ huella: z.string().regex(/^[0-9a-f]{64}$/) });
const esquemaFiltroPrompts = z.strictObject({ agente });
/** Las dos versiones que vio quien vuelve atrás: si otra activación pasó, no se vuelve. */
const esquemaVolverAtras = z.strictObject({ agente, activaId: z.uuid(), anteriorId: z.uuid() });
const esquemaFiltroPropuestas = z.strictObject({
  estado: z.enum(EstadoPropuesta).optional(),
  pagina: z.coerce.number().int().min(1).max(10_000).default(1),
});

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

/**
 * Precios de los modelos (tarea 5.5): con ellos se mide el gasto y se aplica el tope. Solo se
 * agregan: el gasto ya medido no cambia.
 */
@Controller('admin-api/ia/precios')
export class PreciosController {
  constructor(@Inject(PreciosService) private readonly precios: PreciosService) {}

  @Get()
  listar() {
    return this.precios.listar();
  }

  /** Los modelos de la lista pública de un proveedor con su precio de referencia (ADR-048). */
  @Get('referencia')
  referencia(@Query(new ValidacionZod(esquemaModelos)) consulta: z.output<typeof esquemaModelos>) {
    return this.precios.referencia(consulta.proveedor);
  }

  /** Descarta un precio sugerido: no cambia el gasto, queda en la auditoría (ADR-048). */
  @Post('sugeridos/descartar')
  @HttpCode(204)
  async descartar(
    @Body(new ValidacionZod(esquemaDescarte)) cuerpo: z.output<typeof esquemaDescarte>,
    @ActorAdmin() actor: Actor,
  ): Promise<void> {
    await this.precios.descartar(cuerpo, actor);
  }

  /** Un precio cambia cuánto se mide y cuándo se llega al tope: exige reautenticación. */
  @Post()
  @Reautenticacion()
  crear(
    @Body(new ValidacionZod(esquemaPrecio)) cuerpo: z.output<typeof esquemaPrecio>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.precios.crear(cuerpo, actor);
  }
}

/**
 * Los modelos de conversación de un proveedor, para elegir el de un agente sin escribirlo
 * (context/12 B79). Solo lee: la lista la pide el gateway con la clave guardada.
 */
@Controller('admin-api/ia/modelos')
export class ModelosController {
  constructor(@Inject(GatewayIaService) private readonly gateway: GatewayIaService) {}

  @Get()
  listar(@Query(new ValidacionZod(esquemaModelos)) consulta: z.output<typeof esquemaModelos>) {
    return this.gateway.modelos(consulta.proveedor);
  }
}

/** Modelo y parámetros de cada agente (tarea 4.4). */
@Controller('admin-api/ia/agentes')
export class AgentesController {
  /** Agentes con una prueba en curso o reciente: una a la vez y cada `ESPERA_PRUEBA_MS`. */
  private readonly pruebas = new Map<AgenteIA, number>();
  /** Cuándo empezaron las pruebas de la última hora, de todos los agentes. */
  private recientes: number[] = [];
  private readonly registro = new Logger(AgentesController.name);

  constructor(
    @Inject(AgentesService) private readonly agentes: AgentesService,
    @Inject(GatewayIaService) private readonly gateway: GatewayIaService,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
  ) {}

  @Get()
  listar() {
    return this.agentes.listar();
  }

  /**
   * Elegir o cambiar el proveedor o el modelo (principal o de respaldo), o subir el tope de
   * tokens, exige reautenticación (cambia quién recibe las conversaciones o cuánto cuesta cada
   * respuesta). Quitar el respaldo, no.
   * Bajar el tope o mover la temperatura, no (context/12 B40).
   */
  @Put(':agente')
  configurar(
    @Param('agente', new ValidacionZod(agente)) nombre: AgenteIA,
    @Body(new ValidacionZod(esquemaAgente)) cuerpo: z.output<typeof esquemaAgente>,
    @ActorAdmin() actor: Actor,
    @ExigirReautenticacion() exigirReautenticacion: () => void,
  ) {
    return this.agentes.configurar(nombre, cuerpo, actor, exigirReautenticacion);
  }

  /**
   * Prueba el agente con un mensaje fijo, sin su prompt ni datos de clientes (tarea 5.1): dice
   * qué modelo respondió, si fue el respaldo, o por qué fallaron los dos. Cuesta unos pocos
   * tokens y queda en el gasto y en la auditoría.
   */
  @Post(':agente/probar')
  @HttpCode(200)
  async probar(
    @Param('agente', new ValidacionZod(agente)) nombre: AgenteIA,
    @Query(new ValidacionZod(esquemaPrueba)) consulta: z.output<typeof esquemaPrueba>,
    @ActorAdmin() actor: Actor,
  ): Promise<ResultadoPrueba> {
    // `?modelo=economico` prueba el modelo económico del tope con los ajustes del agente.
    const economico = consulta.modelo === 'economico';
    const ahora = Date.now();
    const anterior = this.pruebas.get(nombre);
    if (anterior !== undefined && ahora - anterior < ESPERA_PRUEBA_MS) {
      throw new ErrorApi(
        429,
        'prueba_reciente',
        'Ya se está probando este agente o se probó hace poco. Espere unos segundos.',
      );
    }
    this.recientes = this.recientes.filter((inicio) => ahora - inicio < HORA);
    if (this.recientes.length >= PRUEBAS_POR_HORA) {
      this.registro.warn({ evento: 'ia.pruebas_por_hora', maximo: PRUEBAS_POR_HORA });
      throw new ErrorApi(
        429,
        'demasiadas_pruebas',
        'Se hicieron muchas pruebas en la última hora. Intente más tarde.',
      );
    }
    this.recientes.push(ahora);
    // En curso: ninguna otra prueba del agente hasta que termine y pase la espera.
    this.pruebas.set(nombre, Number.POSITIVE_INFINITY);
    let despues: Record<string, unknown> = {
      agente: nombre,
      ...(economico ? { economico: true } : {}),
      resultado: 'error_interno',
    };
    try {
      const resultado = await this.gateway.probar(nombre, { economico });
      despues = {
        agente: nombre,
        ...(economico ? { economico: true } : {}),
        ...(resultado.ok
          ? {
              proveedor: resultado.respondio.proveedor,
              modelo: resultado.respondio.modelo,
              resultado: resultado.respondio.respaldo ? 'respaldo' : 'principal',
            }
          : { resultado: resultado.codigo }),
      };
      return resultado;
    } finally {
      // También si la prueba falló sin respuesta: pudo costar tokens antes de fallar.
      await this.auditarPrueba(nombre, actor, despues);
      // La espera cuenta desde que termina: dos pruebas del mismo agente nunca se cruzan.
      this.pruebas.set(nombre, Date.now());
    }
  }

  /**
   * La prueba ya se hizo (y se cobró): si la auditoría no se puede escribir, se avisa en el log
   * para las alertas y la respuesta sigue, en vez de un 500 que invite a repetirla.
   */
  private async auditarPrueba(nombre: AgenteIA, actor: Actor, despues: Record<string, unknown>) {
    try {
      await this.auditoria.registrarCambio({
        ...actor,
        accion: 'agente_ia.probado',
        entidad: 'AgentConfig',
        entidadId: await this.gateway.idDeAgente(nombre),
        antes: null,
        despues,
      });
    } catch (error) {
      this.registro.error({
        evento: 'auditoria.fallo',
        accion: 'agente_ia.probado',
        agente: nombre,
        error: error instanceof Error ? error.name : 'desconocido',
      });
    }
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

  /**
   * Vuelve a la versión anterior del agente en un clic (tarea 7.4): cambia lo que la IA dice a
   * los clientes, como activar. Exige reautenticación.
   */
  @Post('volver-atras')
  @HttpCode(200)
  @Reautenticacion()
  volverAtras(
    @Body(new ValidacionZod(esquemaVolverAtras)) cuerpo: z.output<typeof esquemaVolverAtras>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.prompts.volverAtras(cuerpo.agente, cuerpo.activaId, cuerpo.anteriorId, actor);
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
  activar(
    @Param('id', pipeId) id: string,
    @Body(new ValidacionZod(esquemaActivar)) cuerpo: z.output<typeof esquemaActivar>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.prompts.activar(id, cuerpo.huella, actor);
  }
}

/**
 * Propuestas del optimizador (tarea 7.4, ADR-028): el admin las lee con su evidencia y las
 * aprueba (publica el prompt) o las rechaza. Ninguna ruta corre el optimizador.
 */
@Controller('admin-api/ia/propuestas')
export class PropuestasController {
  constructor(@Inject(PropuestasService) private readonly propuestas: PropuestasService) {}

  @Get()
  listar(
    @Query(new ValidacionZod(esquemaFiltroPropuestas))
    filtro: z.output<typeof esquemaFiltroPropuestas>,
  ) {
    return this.propuestas.listar(filtro);
  }

  @Get(':id')
  detalle(@Param('id', pipeId) id: string) {
    return this.propuestas.detalle(id);
  }

  /** Publica el prompt propuesto: como activar, exige reautenticación (docs/03 §4). */
  @Post(':id/aprobar')
  @HttpCode(200)
  @Reautenticacion()
  aprobar(
    @Param('id', pipeId) id: string,
    @Body(new ValidacionZod(esquemaActivar)) cuerpo: z.output<typeof esquemaActivar>,
    @ActorAdmin() actor: Actor,
  ) {
    return this.propuestas.aprobar(id, cuerpo.huella, actor);
  }

  /** Rechazar no cambia lo que la IA dice: no exige reautenticación. */
  @Post(':id/rechazar')
  @HttpCode(200)
  rechazar(@Param('id', pipeId) id: string, @ActorAdmin() actor: Actor) {
    return this.propuestas.rechazar(id, actor);
  }
}
