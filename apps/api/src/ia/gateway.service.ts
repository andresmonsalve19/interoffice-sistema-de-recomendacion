import { telefonosDe } from '@interoffice/shared';
import { AjustesService } from '../ajustes/ajustes.service.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  type AgenteIA,
  type ConfiguracionAgente,
  crearGateway,
  crearGeneradorOpenAI,
  ErrorDeIA,
  type FabricaDeModelos,
  type GatewayIA,
  type GeneradorDeEmbeddings,
  ErrorListaModelos,
  type IntentoFallido,
  listarModelos,
  type ModeloElegido,
  MODELO_EMBEDDINGS,
  type MotivoLlamada,
  type Respondio,
  type ProveedorIA,
  type UsoDeLlamada,
  CONTACTO_COMERCIAL,
  contactoComercial,
  ponerContacto,
} from '@interoffice/ai';
import { type ClientePrisma, Prisma } from '@interoffice/db';
import { PRISMA } from '../configuracion.js';
import { ClavesService } from './claves.service.js';
import { PresupuestoService } from './presupuesto.service.js';

/** Un prompt que reemplaza al activo de su agente en una evaluación (`conPromptsSustitutos`). */
export interface PromptSustituto {
  id: string;
  contenido: string;
}

/** Para las pruebas: otra fábrica de modelos (sin red) y esperas cortas entre reintentos. */
export const OPCIONES_GATEWAY = Symbol('OPCIONES_GATEWAY');
export interface OpcionesGateway {
  fabrica?: FabricaDeModelos;
  esperaBaseMs?: number;
  tiempoPorIntentoMs?: number;
  /** Otro generador de embeddings para las búsquedas del asesor (sin llamar a OpenAI). */
  fabricaEmbeddings?: FabricaEmbeddings;
  /** Otro `fetch` para pedir la lista de modelos de un proveedor (sin red). */
  fetchModelos?: typeof globalThis.fetch;
}

/** Cuánto se guarda la lista de modelos de un proveedor antes de volver a pedirla. */
export const VIGENCIA_LISTA_MODELOS_MS = 10 * 60_000;
/**
 * Cuánto se recuerda que el proveedor no dio la lista: con el proveedor caído, abrir el panel no
 * espera otra vez los 10 s de la solicitud, y al minuto se vuelve a intentar.
 */
export const VIGENCIA_FALLA_MODELOS_MS = 60_000;

/** La lista de modelos que el panel ofrece para un proveedor (`GatewayIaService.modelos`). */
export type ListaModelos =
  | { estado: 'ok'; modelos: string[] }
  | { estado: 'sin_clave' | 'clave_rechazada' | 'no_disponible'; modelos: [] };

/**
 * Crea el generador de embeddings con la clave de OpenAI del panel; `alMedir` recibe los tokens
 * que cobró cada llamada.
 */
export type FabricaEmbeddings = (
  clave: string,
  alMedir: (tokens: number) => void,
) => GeneradorDeEmbeddings;

/** Tiempo máximo del embedding de una búsqueda: si tarda más, se busca solo por palabras. */
const TIEMPO_EMBEDDING_CONSULTA_MS = 4_000;

/** A quién se carga el embedding de una búsqueda en `UsageEvent` (tarea 5.5). */
export interface ContextoEmbedding {
  agente: AgenteIA;
  conversacionId: string | null;
}

/** Una búsqueda fuera de una conversación (pruebas, herramientas sueltas): la paga el asesor. */
export const SIN_CONVERSACION: ContextoEmbedding = { agente: 'ASESOR', conversacionId: null };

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
/** Cada cuánto se repite en el log el aviso del tope, por agente y causa. */
const AVISO_PRESUPUESTO_MS = 60_000;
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

/** El precio de un modelo por millón de tokens; los de la caché son opcionales. */
export interface PrecioModelo {
  usdPorMTokIn: Prisma.Decimal;
  usdPorMTokOut: Prisma.Decimal;
  usdPorMTokCacheLectura?: Prisma.Decimal | null;
  usdPorMTokCacheEscritura?: Prisma.Decimal | null;
}

/** Los tokens de una llamada; los de la caché son parte de los de entrada. */
export interface TokensDeLlamada {
  entrada: number;
  salida: number;
  cacheLectura?: number;
  cacheEscritura?: number;
}

/**
 * Costo en USD de una llamada con el precio vigente, redondeado a 6 decimales como la tabla.
 * Los tokens de la caché se cobran a su precio; sin él, al de entrada (nunca menos de lo que
 * el proveedor cobraría sin caché, salvo que el panel registre su precio, ADR-020).
 */
export function costoDeLlamada(precio: PrecioModelo, tokens: TokensDeLlamada): Prisma.Decimal {
  const lectura = tokens.cacheLectura ?? 0;
  const escritura = tokens.cacheEscritura ?? 0;
  const normales = Math.max(tokens.entrada - lectura - escritura, 0);
  return precio.usdPorMTokIn
    .mul(normales)
    .plus((precio.usdPorMTokCacheLectura ?? precio.usdPorMTokIn).mul(lectura))
    .plus((precio.usdPorMTokCacheEscritura ?? precio.usdPorMTokIn).mul(escritura))
    .plus(precio.usdPorMTokOut.mul(tokens.salida))
    .div(1_000_000)
    .toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP);
}

/**
 * El gateway de IA de la API (tarea 5.1, ADR-016): lee el modelo, el respaldo y el prompt de
 * cada agente en cada llamada (cambiar de proveedor en el panel no pide desplegar), descifra
 * la clave solo en memoria y registra cada llamada en `UsageEvent` con el precio de
 * `ModelPricing` vigente. Al tope de gasto del mes detiene la IA o la pasa al modelo económico
 * (tarea 5.5, ADR-020).
 */
@Injectable()
export class GatewayIaService {
  private readonly registro = new Logger(GatewayIaService.name);
  readonly gateway: GatewayIA;
  private readonly fabricaEmbeddings: FabricaEmbeddings;
  /** Para avisar una sola vez que falta la clave de OpenAI (no en cada búsqueda). */
  private avisoSinClave = false;
  /** Cuándo se avisó por última vez del tope, por agente y causa. */
  private readonly avisosPresupuesto = new Map<string, number>();
  /**
   * Prompts que reemplazan a los activos, solo dentro de `conPromptsSustitutos` (la corrida del
   * set dorado con el prompt candidato del optimizador, tarea 7.3). Fuera de ese contexto, como
   * el chat de los clientes, no hay nada aquí.
   */
  private readonly sustitutos = new AsyncLocalStorage<ReadonlyMap<AgenteIA, PromptSustituto>>();
  /**
   * Listas de modelos por proveedor, con la huella de la clave que las pidió: una clave nueva no
   * ve la lista de la anterior. Una sola solicitud en curso por proveedor.
   */
  private readonly listas = new Map<
    ProveedorIA,
    { huella: string; hasta: number; lista: Promise<string[]> }
  >();
  private readonly fetchModelos: typeof globalThis.fetch | undefined;

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(ClavesService) private readonly claves: ClavesService,
    @Inject(PresupuestoService) private readonly presupuesto: PresupuestoService,
    @Inject(OPCIONES_GATEWAY) opciones: OpcionesGateway,
    @Optional() @Inject(AjustesService) private readonly ajustes?: AjustesService,
  ) {
    this.fetchModelos = opciones.fetchModelos;
    this.fabricaEmbeddings =
      opciones.fabricaEmbeddings ??
      ((clave, alMedir) =>
        crearGeneradorOpenAI({
          clave,
          alMedir,
          tiempoMaximoMs: TIEMPO_EMBEDDING_CONSULTA_MS,
          maxReintentos: 0,
        }));
    this.gateway = crearGateway({
      configuracion: (agente, motivo) => this.configuracionConTope(agente, motivo),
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

  /**
   * La configuración que usa la llamada, con el tope del mes aplicado. Al tope, `BLOQUEAR`
   * detiene la IA; `DEGRADAR` usa el modelo económico sin respaldo, o la detiene si no hay
   * modelo económico (falla cerrado) o si el gasto llegó al techo de 2 veces el tope (B51).
   * La prueba del panel (un mensaje fijo de 32 tokens) no se detiene: sirve para revisar los
   * modelos, y con `?modelo=economico` prueba el económico antes de que haga falta.
   */
  async configuracionConTope(
    agente: AgenteIA,
    motivo: MotivoLlamada,
  ): Promise<ConfiguracionAgente | null> {
    const config = await this.configuracion(agente);
    if (!config || motivo === 'PRUEBA') return config;
    const estado = await this.presupuesto.estado();
    if (!estado.alcanzado) return config;
    if (estado.accion === 'DEGRADAR' && estado.economico) {
      this.avisarPresupuesto(agente, 'DEGRADAR', estado.economico);
      return { ...config, principal: estado.economico, respaldo: null };
    }
    this.avisarPresupuesto(agente, estado.accion === 'BLOQUEAR' ? estado.motivo : 'SIN_ECONOMICO');
    throw new ErrorDeIA('PRESUPUESTO', 'Se alcanzó el tope de gasto del mes.');
  }

  /** ¿La IA está detenida por el tope? El chat lo pregunta antes de abrir una conversación. */
  detenida(): Promise<boolean> {
    return this.presupuesto.detenida();
  }

  /**
   * Con el tope alcanzado y `DEGRADAR`, el modelo económico con que sigue la IA; si no, `null`.
   * Para el monitor «Chat con la IA» (ADR-049): revisa la clave del proveedor que de verdad se
   * usa. No avisa del tope (eso lo hace la llamada).
   */
  async modeloAlTope(): Promise<ModeloElegido | null> {
    const estado = await this.presupuesto.estado();
    return estado.alcanzado && estado.accion === 'DEGRADAR' ? estado.economico : null;
  }

  /**
   * ¿Se alcanzó el tope del mes? Con `DEGRADAR` la IA sigue con el modelo económico: el
   * optimizador (7.3) no compara corridas así, porque no serían del modelo configurado.
   */
  async alTope(): Promise<boolean> {
    return (await this.presupuesto.estado()).alcanzado;
  }

  /** Qué parte del tope del mes va gastada, o `null` sin tope (para el evaluador, 7.1). */
  fraccionDelTope(): Promise<number | null> {
    return this.presupuesto.fraccionDelTope();
  }

  /**
   * Avisa en el log que el tope cambió la llamada, a lo sumo una vez por minuto y por agente y
   * causa: al tope, cada mensaje lo repetiría y llenaría el log.
   */
  private avisarPresupuesto(agente: AgenteIA, causa: string, economico?: ModeloElegido): void {
    const llave = `${agente}:${causa}`;
    const ahora = Date.now();
    const anterior = this.avisosPresupuesto.get(llave);
    if (anterior !== undefined && ahora - anterior < AVISO_PRESUPUESTO_MS) return;
    this.avisosPresupuesto.set(llave, ahora);
    this.registro.warn({
      evento: 'ia.presupuesto',
      agente,
      accion: causa === 'DEGRADAR' ? 'DEGRADAR' : 'DETENER',
      causa,
      ...economico,
    });
  }

  /**
   * Corre `trabajo` con estos prompts en lugar de los activos de sus agentes: lo que llame al
   * gateway dentro de él (también en sus promesas) los usa. Es solo para la evaluación de una
   * propuesta, que corre en la consola; ninguna ruta lo usa.
   */
  conPromptsSustitutos<T>(
    prompts: ReadonlyMap<AgenteIA, PromptSustituto>,
    trabajo: () => Promise<T>,
  ): Promise<T> {
    return this.sustitutos.run(prompts, trabajo);
  }

  /** El renglón del contacto de comercial con los datos de Configuración (ADR-042). */
  async contactoVigente(): Promise<string> {
    if (!this.ajustes) return CONTACTO_COMERCIAL;
    const empresa = await this.ajustes.leer('empresa');
    return contactoComercial(telefonosDe(empresa), empresa.correoComercial);
  }

  /**
   * La configuración del agente y su prompt activo, leídos en cada llamada, sin el tope: el
   * chat la lee también para proteger los prompts de los subagentes. Dentro de
   * `conPromptsSustitutos`, el prompt es el sustituto. El prompt lleva el contacto que rige
   * (ADR-042); con `crudo`, el texto tal como está guardado: el optimizador propone cambios sobre
   * ese, para que la versión nueva conserve el renglón original o la marca del contacto.
   */
  async configuracion(
    agente: AgenteIA,
    opciones: { crudo?: boolean } = {},
  ): Promise<ConfiguracionAgente | null> {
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
    const sustituto = this.sustitutos.getStore()?.get(agente);
    const prompt =
      sustituto ?? (fila.promptVersion?.estado === 'ACTIVA' ? fila.promptVersion : null);
    return {
      principal: { proveedor: fila.proveedor, modelo: fila.modelo },
      respaldo:
        fila.proveedorRespaldo && fila.modeloRespaldo
          ? { proveedor: fila.proveedorRespaldo, modelo: fila.modeloRespaldo }
          : null,
      temperatura: fila.temperatura.toNumber(),
      maxTokens: fila.maxTokens,
      // El contacto que rige va en el prompt al momento: cambiarlo no pide otra versión.
      prompt: prompt
        ? {
            id: prompt.id,
            contenido: opciones.crudo
              ? prompt.contenido
              : ponerContacto(prompt.contenido, await this.contactoVigente()),
          }
        : null,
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
        tokensCacheLectura: uso.tokensCacheLectura,
        tokensCacheEscritura: uso.tokensCacheEscritura,
        costoUsd: precio
          ? costoDeLlamada(precio, {
              entrada: uso.tokensEntrada,
              salida: uso.tokensSalida,
              cacheLectura: uso.tokensCacheLectura,
              cacheEscritura: uso.tokensCacheEscritura,
            })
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
      select: {
        usdPorMTokIn: true,
        usdPorMTokOut: true,
        usdPorMTokCacheLectura: true,
        usdPorMTokCacheEscritura: true,
      },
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
  async probar(agente: AgenteIA, opciones: { economico?: boolean } = {}): Promise<ResultadoPrueba> {
    const inicio = performance.now();
    const duracion = () => Math.round(performance.now() - inicio);
    try {
      // El modelo económico del tope (tarea 5.5) se prueba con los ajustes del agente.
      const modelo = opciones.economico ? await this.presupuesto.modeloEconomico() : undefined;
      if (modelo === null) {
        throw new ErrorDeIA('SIN_CONFIGURACION', 'No hay un modelo económico guardado.');
      }
      const resultado = await this.gateway.probar(agente, {
        tiempoMaximoMs: TIEMPO_PRUEBA_MS,
        tiempoPorIntentoMs: INTENTO_PRUEBA_MS,
        modelo,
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
   * Los modelos de conversación que la clave del proveedor puede usar, para el desplegable del
   * panel (context/12 B79). Solo el gateway descifra claves (docs/03 §20); la clave nunca sale
   * en la respuesta ni en el log. Sin clave o si el proveedor falla, el panel deja escribir el
   * nombre a mano. La lista se guarda 10 minutos: abrir el panel no llama al proveedor cada vez.
   */
  async modelos(proveedor: ProveedorIA): Promise<ListaModelos> {
    const clave = await this.claves.claveActiva(proveedor);
    if (!clave) return { estado: 'sin_clave', modelos: [] };
    const huella = createHash('sha256').update(clave).digest('hex');
    const ahora = Date.now();
    let guardada = this.listas.get(proveedor);
    if (!guardada || guardada.huella !== huella || guardada.hasta <= ahora) {
      const lista = listarModelos(proveedor, clave, {
        ...(this.fetchModelos ? { fetch: this.fetchModelos } : {}),
      });
      const nueva = { huella, hasta: ahora + VIGENCIA_LISTA_MODELOS_MS, lista };
      this.listas.set(proveedor, nueva);
      // Una falla se recuerda solo un minuto, y se registra una vez (no en cada consulta).
      lista.catch((error: unknown) => {
        nueva.hasta = Math.min(nueva.hasta, Date.now() + VIGENCIA_FALLA_MODELOS_MS);
        this.registro.warn({
          evento: 'ia.lista_modelos_fallo',
          proveedor,
          // Texto fijo de `listarModelos` con el estado HTTP, nunca la clave ni el cuerpo.
          error: error instanceof ErrorListaModelos ? error.message : 'desconocido',
        });
      });
      guardada = nueva;
    }
    try {
      return { estado: 'ok', modelos: await guardada.lista };
    } catch (error) {
      return {
        estado:
          error instanceof ErrorListaModelos && error.claveRechazada
            ? 'clave_rechazada'
            : 'no_disponible',
        modelos: [],
      };
    }
  }

  /**
   * El embedding de una búsqueda del asesor (tarea 5.2, docs/03 §24), o `null` sin la clave de
   * OpenAI. Pasa por aquí para que solo el gateway descifre claves (docs/03 §20). Sin
   * reintentos y con 4 s: si falla, lanza y el asesor busca por palabras. El texto ya llega sin
   * datos personales. Su costo va a `UsageEvent` a nombre de `contexto` (tarea 5.5). Con la IA
   * detenida por el tope también da `null`: la búsqueda sigue por palabras, sin gastar.
   */
  async embeddingDeConsulta(
    texto: string,
    contexto: ContextoEmbedding,
  ): Promise<EmbeddingDeConsulta | null> {
    if (await this.presupuesto.detenida()) return null;
    const clave = await this.claves.claveActiva('OPENAI');
    if (!clave) {
      if (!this.avisoSinClave) {
        this.avisoSinClave = true;
        this.registro.warn({ evento: 'ia.embeddings_sin_clave' });
      }
      return null;
    }
    this.avisoSinClave = false;
    let tokens: number | null = null;
    const generador = this.fabricaEmbeddings(clave, (medidos) => {
      tokens = medidos;
    });
    try {
      const [vector] = await generador.generar([texto]);
      return vector ? { vector, modelo: generador.modelo } : null;
    } finally {
      // También si el vector salió mal después de medir: OpenAI ya lo cobró.
      if (tokens !== null) await this.registrarEmbedding(tokens, contexto);
    }
  }

  /**
   * El embedding ya se cobró: si no se puede registrar, la búsqueda sigue y se avisa en el log
   * (como `ia.uso_sin_registrar` de los modelos), sin el texto.
   */
  private async registrarEmbedding(tokens: number, contexto: ContextoEmbedding): Promise<void> {
    const uso: UsoDeLlamada = {
      agente: contexto.agente,
      proveedor: 'OPENAI',
      modelo: MODELO_EMBEDDINGS.id,
      tokensEntrada: tokens,
      tokensSalida: 0,
      tokensCacheLectura: 0,
      tokensCacheEscritura: 0,
      conversacionId: contexto.conversacionId,
      respaldo: false,
    };
    try {
      await this.registrarUso(uso);
    } catch (error) {
      this.registro.error({
        evento: 'ia.uso_sin_registrar',
        agente: uso.agente,
        proveedor: uso.proveedor,
        modelo: uso.modelo,
        tokensEntrada: tokens,
        tokensSalida: 0,
        error: error instanceof Error ? error.name : 'desconocido',
      });
    }
  }
}
