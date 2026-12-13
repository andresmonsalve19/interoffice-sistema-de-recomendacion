import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type AgenteIA,
  type ConfiguracionAgente,
  crearGateway,
  crearGeneradorOpenAI,
  ErrorDeIA,
  type FabricaDeModelos,
  type GatewayIA,
  type GeneradorDeEmbeddings,
  type IntentoFallido,
  type Respondio,
  type ProveedorIA,
  type UsoDeLlamada,
} from '@interoffice/ai';
import { type ClientePrisma, Prisma } from '@interoffice/db';
import { PRISMA } from '../configuracion.js';
import { ClavesService } from './claves.service.js';

/** Para las pruebas: otra fábrica de modelos (sin red) y esperas cortas entre reintentos. */
export const OPCIONES_GATEWAY = Symbol('OPCIONES_GATEWAY');
export interface OpcionesGateway {
  fabrica?: FabricaDeModelos;
  esperaBaseMs?: number;
  tiempoPorIntentoMs?: number;
  /** Otro generador de embeddings para las búsquedas del asesor (sin llamar a OpenAI). */
  fabricaEmbeddings?: FabricaEmbeddings;
}

/** Crea el generador de embeddings con la clave de OpenAI del panel. */
export type FabricaEmbeddings = (clave: string) => GeneradorDeEmbeddings;

/** Tiempo máximo del embedding de una búsqueda: si tarda más, se busca solo por palabras. */
const TIEMPO_EMBEDDING_CONSULTA_MS = 4_000;

/** El vector de una consulta y el modelo que lo hizo (para compararlo con los del catálogo). */
export interface EmbeddingDeConsulta {
  vector: number[];
  modelo: string;
}

/**
 * Tiempos de la prueba del panel: 11 s por intento, para que el respaldo alcance a contestar si
 * el principal se cuelga (2 × 11 s), y 25 s en total, por debajo de los 30 s que el panel espera
 * cada pedido (`ESPERA_MAXIMA_MS`), con margen para leer la configuración y auditar.
 */
const TIEMPO_PRUEBA_MS = 25_000;
const INTENTO_PRUEBA_MS = 11_000;

/** Resultado de probar un agente desde el panel: nunca trae el texto de un error del proveedor. */
export type ResultadoPrueba =
  | {
      ok: true;
      respondio: Respondio;
      tokensEntrada: number;
      tokensSalida: number;
      duracionMs: number;
      /**
       * El modelo que respondió no tiene precio en `ModelPricing`: su gasto queda en 0 y el
       * presupuesto no lo ve (context/12 B43). El panel lo advierte.
       */
      sinPrecio: boolean;
    }
  | {
      ok: false;
      codigo: ErrorDeIA['codigo'];
      mensaje: string;
      intentos: readonly IntentoFallido[];
      duracionMs: number;
    };

/** Costo en USD de una llamada con el precio vigente, redondeado a 6 decimales como la tabla. */
export function costoDeLlamada(
  precio: { usdPorMTokIn: Prisma.Decimal; usdPorMTokOut: Prisma.Decimal },
  tokensEntrada: number,
  tokensSalida: number,
): Prisma.Decimal {
  return precio.usdPorMTokIn
    .mul(tokensEntrada)
    .plus(precio.usdPorMTokOut.mul(tokensSalida))
    .div(1_000_000)
    .toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP);
}

/**
 * El gateway de IA de la API (tarea 5.1, ADR-016): lee el modelo, el respaldo y el prompt de
 * cada agente en cada llamada (cambiar de proveedor en el panel no pide desplegar), descifra
 * la clave solo en memoria y registra cada llamada en `UsageEvent` con el precio de
 * `ModelPricing` vigente.
 */
@Injectable()
export class GatewayIaService {
  private readonly registro = new Logger(GatewayIaService.name);
  readonly gateway: GatewayIA;
  private readonly fabricaEmbeddings: FabricaEmbeddings;
  /** Para avisar una sola vez que falta la clave de OpenAI (no en cada búsqueda). */
  private avisoSinClave = false;

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(ClavesService) private readonly claves: ClavesService,
    @Inject(OPCIONES_GATEWAY) opciones: OpcionesGateway,
  ) {
    this.fabricaEmbeddings =
      opciones.fabricaEmbeddings ??
      ((clave) =>
        crearGeneradorOpenAI({
          clave,
          tiempoMaximoMs: TIEMPO_EMBEDDING_CONSULTA_MS,
          maxReintentos: 0,
        }));
    this.gateway = crearGateway({
      configuracion: (agente) => this.configuracion(agente),
      clave: (proveedor) => this.claves.claveActiva(proveedor),
      registrarUso: (uso) => this.registrarUso(uso),
      // Como objeto (RegistroNest lo escribe en `datos`, con los campos ocultos): solo el modelo,
      // el motivo y el estado HTTP, nunca el mensaje ni el cuerpo enviado.
      alFallar: (aviso) => {
        this.registro.warn({ evento: 'ia.fallo', ...aviso });
      },
      // Una respuesta cobrada que no queda en el gasto (flujo cortado, sin conteo de tokens).
      alUsoSinMedir: (aviso) => {
        this.registro.warn({ evento: 'ia.uso_sin_medir', ...aviso });
      },
      alFallarRegistro: (error, uso) => {
        this.registro.error({
          evento: 'ia.uso_sin_registrar',
          agente: uso.agente,
          proveedor: uso.proveedor,
          modelo: uso.modelo,
          tokensEntrada: uso.tokensEntrada,
          tokensSalida: uso.tokensSalida,
          error: error instanceof Error ? error.name : 'desconocido',
        });
      },
      ...(opciones.fabrica ? { fabrica: opciones.fabrica } : {}),
      ...(opciones.esperaBaseMs === undefined ? {} : { esperaBaseMs: opciones.esperaBaseMs }),
      ...(opciones.tiempoPorIntentoMs === undefined
        ? {}
        : { tiempoPorIntentoMs: opciones.tiempoPorIntentoMs }),
    });
  }

  /** La configuración del agente y su prompt activo, leídos en cada llamada. */
  async configuracion(agente: AgenteIA): Promise<ConfiguracionAgente | null> {
    const fila = await this.bd.agentConfig.findUnique({
      where: { agente },
      select: {
        proveedor: true,
        modelo: true,
        temperatura: true,
        maxTokens: true,
        proveedorRespaldo: true,
        modeloRespaldo: true,
        promptVersion: { select: { id: true, contenido: true, estado: true } },
      },
    });
    if (!fila) return null;
    const prompt = fila.promptVersion?.estado === 'ACTIVA' ? fila.promptVersion : null;
    return {
      principal: { proveedor: fila.proveedor, modelo: fila.modelo },
      respaldo:
        fila.proveedorRespaldo && fila.modeloRespaldo
          ? { proveedor: fila.proveedorRespaldo, modelo: fila.modeloRespaldo }
          : null,
      temperatura: fila.temperatura.toNumber(),
      maxTokens: fila.maxTokens,
      prompt: prompt ? { id: prompt.id, contenido: prompt.contenido } : null,
    };
  }

  /**
   * Registra la llamada con el precio vigente de su modelo. Sin precio registrado, el costo
   * queda en 0 y se avisa en el log (context/12 B43): el gasto real lo cobra el proveedor.
   */
  async registrarUso(uso: UsoDeLlamada): Promise<void> {
    const precio = await this.precioVigente(uso.proveedor, uso.modelo);
    if (!precio) {
      this.registro.warn({ evento: 'ia.sin_precio', proveedor: uso.proveedor, modelo: uso.modelo });
    }
    await this.bd.usageEvent.create({
      data: {
        agente: uso.agente,
        proveedor: uso.proveedor,
        modelo: uso.modelo,
        tokensIn: uso.tokensEntrada,
        tokensOut: uso.tokensSalida,
        costoUsd: precio
          ? costoDeLlamada(precio, uso.tokensEntrada, uso.tokensSalida)
          : new Prisma.Decimal(0),
        conversationId: uso.conversacionId,
      },
    });
  }

  /** El precio vigente del modelo, o `null` si nadie lo ha registrado. */
  private precioVigente(proveedor: ProveedorIA, modelo: string) {
    return this.bd.modelPricing.findFirst({
      where: { proveedor, modelo, vigenteDesde: { lte: new Date() } },
      orderBy: { vigenteDesde: 'desc' },
      select: { usdPorMTokIn: true, usdPorMTokOut: true },
    });
  }

  /**
   * Si el modelo que respondió no tiene precio vigente. La prueba ya se cobró: si la consulta
   * falla, no se convierte en un 500 que invita a repetirla; se avisa como sin precio.
   */
  private async sinPrecio({ proveedor, modelo }: Respondio): Promise<boolean> {
    try {
      return (await this.precioVigente(proveedor, modelo)) === null;
    } catch (error) {
      this.registro.warn({
        evento: 'ia.precio_sin_leer',
        proveedor,
        modelo,
        error: error instanceof Error ? error.name : 'desconocido',
      });
      return true;
    }
  }

  /** El id de la configuración del agente, para la auditoría; `null` si no existe. */
  async idDeAgente(agente: AgenteIA): Promise<string | null> {
    const fila = await this.bd.agentConfig.findUnique({ where: { agente }, select: { id: true } });
    return fila?.id ?? null;
  }

  /**
   * Prueba el agente con un mensaje fijo, sin su prompt ni datos de clientes, y dice qué
   * modelo respondió. Registra el uso como cualquier llamada.
   */
  async probar(agente: AgenteIA): Promise<ResultadoPrueba> {
    const inicio = performance.now();
    const duracion = () => Math.round(performance.now() - inicio);
    try {
      const resultado = await this.gateway.probar(agente, {
        tiempoMaximoMs: TIEMPO_PRUEBA_MS,
        tiempoPorIntentoMs: INTENTO_PRUEBA_MS,
      });
      return {
        ok: true,
        respondio: resultado.respondio,
        tokensEntrada: resultado.tokensEntrada,
        tokensSalida: resultado.tokensSalida,
        duracionMs: duracion(),
        sinPrecio: await this.sinPrecio(resultado.respondio),
      };
    } catch (error) {
      if (!ErrorDeIA.esInstancia(error)) throw error;
      return {
        ok: false,
        codigo: error.codigo,
        mensaje: error.message,
        intentos: error.intentos,
        duracionMs: duracion(),
      };
    }
  }

  /**
   * El embedding de una búsqueda del asesor (tarea 5.2, docs/03 §24), o `null` sin la clave de
   * OpenAI. Pasa por aquí para que solo el gateway descifre claves (docs/03 §20). Sin
   * reintentos y con 4 s: si falla, lanza y el asesor busca por palabras. El texto ya llega sin
   * datos personales. Su costo aún no va a `UsageEvent` (tarea 5.5).
   */
  async embeddingDeConsulta(texto: string): Promise<EmbeddingDeConsulta | null> {
    const clave = await this.claves.claveActiva('OPENAI');
    if (!clave) {
      if (!this.avisoSinClave) {
        this.avisoSinClave = true;
        this.registro.warn({ evento: 'ia.embeddings_sin_clave' });
      }
      return null;
    }
    this.avisoSinClave = false;
    const generador = this.fabricaEmbeddings(clave);
    const [vector] = await generador.generar([texto]);
    return vector ? { vector, modelo: generador.modelo } : null;
  }
}
