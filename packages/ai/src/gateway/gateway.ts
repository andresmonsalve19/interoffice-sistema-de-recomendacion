import { generateText, type ModelMessage } from 'ai';
import {
  crearModeloDeProveedor,
  type AgenteIA,
  type FabricaDeModelos,
  type ProveedorIA,
} from '../proveedores.js';
import { ErrorDeIA } from './errores.js';
import {
  crearModeloConRespaldo,
  type AvisoDeFallo,
  type ModeloConRespaldo,
  type ModeloElegido,
  type Respondio,
  type UsoDeLlamada,
} from './modelo-con-respaldo.js';

/** La configuración de un agente como la guarda el panel (`AgentConfig` y su prompt activo). */
export interface ConfiguracionAgente {
  principal: ModeloElegido;
  respaldo: ModeloElegido | null;
  /** De 0 a 2; el gateway la recorta al máximo de cada proveedor. */
  temperatura: number;
  maxTokens: number;
  /** El prompt ACTIVO del agente, o `null` si no tiene. */
  prompt: { id: string; contenido: string } | null;
}

/**
 * Lo que el gateway necesita del servidor. Se consulta en cada `preparar`: un cambio de
 * proveedor, modelo o prompt en el panel vale desde la siguiente llamada, sin desplegar.
 */
export interface PuertosGateway {
  configuracion(agente: AgenteIA): Promise<ConfiguracionAgente | null>;
  /** La clave en claro del proveedor, o `null`. Nunca se registra ni se devuelve. */
  clave(proveedor: ProveedorIA): Promise<string | null>;
  registrarUso(uso: UsoDeLlamada): Promise<void>;
  /** Un intento fallido, sin la conversación ni la clave: para el log del servidor. */
  alFallar?(aviso: AvisoDeFallo): void;
  alFallarRegistro?(error: unknown, uso: UsoDeLlamada): void;
  /** Solo para pruebas: reemplaza a los proveedores reales. */
  fabrica?: FabricaDeModelos;
  reintentos?: number;
  esperaBaseMs?: number;
}

/** Lo que se pasa al SDK (`generateText`, `streamText`) para que hable un agente. */
export interface AgentePreparado {
  agente: AgenteIA;
  modelo: ModeloConRespaldo;
  /** El prompt activo del agente, como instrucciones del sistema. */
  system: string;
  promptVersionId: string;
  principal: ModeloElegido;
  respaldo: ModeloElegido | null;
  /** Reintentos del SDK en 0: los hace el gateway, por modelo, antes de pasar al respaldo. */
  ajustes: { temperature: number; maxOutputTokens: number; maxRetries: 0 };
}

export interface ContextoLlamada {
  /** La conversación a la que se carga el gasto (`UsageEvent.conversationId`). */
  conversacionId?: string | null;
}

export interface OpcionesGenerarTexto extends ContextoLlamada {
  mensajes: ModelMessage[];
  senal?: AbortSignal;
  /** Tiempo máximo de toda la llamada, con reintentos y respaldo. Por defecto, 60 s. */
  tiempoMaximoMs?: number;
  /** Tope de tokens de salida menor que el del agente (p. ej., una prueba corta). */
  maxTokens?: number;
  /**
   * Sin el prompt del agente: solo para probar desde el panel que el proveedor, el modelo y la
   * clave responden, con un mensaje fijo y sin pagar los tokens del prompt.
   */
  sinPrompt?: boolean;
}

export interface TextoGenerado {
  texto: string;
  respondio: Respondio;
  tokensEntrada: number;
  tokensSalida: number;
}

export interface GatewayIA {
  preparar(agente: AgenteIA, contexto?: ContextoLlamada): Promise<AgentePreparado>;
  generarTexto(agente: AgenteIA, opciones: OpcionesGenerarTexto): Promise<TextoGenerado>;
}

const NADA = () => undefined;

/**
 * Gateway de IA multiproveedor (tarea 5.1, ADR-016). El proveedor, el modelo, el respaldo, la
 * temperatura, el tope de tokens y el prompt de cada agente salen del panel en cada llamada;
 * nada de eso está fijo en el código (docs/04 §1).
 */
export function crearGateway(puertos: PuertosGateway): GatewayIA {
  async function leerConfiguracion(agente: AgenteIA): Promise<ConfiguracionAgente> {
    const config = await puertos.configuracion(agente);
    if (!config) {
      throw new ErrorDeIA('SIN_CONFIGURACION', `El agente ${agente} no tiene modelo configurado.`);
    }
    return config;
  }

  function armarModelo(
    agente: AgenteIA,
    config: ConfiguracionAgente,
    contexto: ContextoLlamada,
  ): ModeloConRespaldo {
    return crearModeloConRespaldo({
      agente,
      principal: config.principal,
      respaldo: config.respaldo,
      conversacionId: contexto.conversacionId ?? null,
      obtenerClave: (proveedor) => puertos.clave(proveedor),
      fabrica: puertos.fabrica ?? crearModeloDeProveedor,
      registrarUso: (uso) => puertos.registrarUso(uso),
      alFallar: puertos.alFallar?.bind(puertos) ?? NADA,
      alFallarRegistro: puertos.alFallarRegistro?.bind(puertos) ?? NADA,
      ...(puertos.reintentos === undefined ? {} : { reintentos: puertos.reintentos }),
      ...(puertos.esperaBaseMs === undefined ? {} : { esperaBaseMs: puertos.esperaBaseMs }),
    });
  }

  async function preparar(
    agente: AgenteIA,
    contexto: ContextoLlamada = {},
  ): Promise<AgentePreparado> {
    const config = await leerConfiguracion(agente);
    if (!config.prompt) {
      throw new ErrorDeIA('SIN_PROMPT', `El agente ${agente} no tiene un prompt activo.`);
    }
    return {
      agente,
      modelo: armarModelo(agente, config, contexto),
      system: config.prompt.contenido,
      promptVersionId: config.prompt.id,
      principal: config.principal,
      respaldo: config.respaldo,
      ajustes: {
        temperature: config.temperatura,
        maxOutputTokens: config.maxTokens,
        maxRetries: 0,
      },
    };
  }

  async function generarTexto(
    agente: AgenteIA,
    opciones: OpcionesGenerarTexto,
  ): Promise<TextoGenerado> {
    let preparado: Pick<AgentePreparado, 'modelo' | 'ajustes'> & { system?: string };
    if (opciones.sinPrompt) {
      const config = await leerConfiguracion(agente);
      preparado = {
        modelo: armarModelo(agente, config, opciones),
        ajustes: {
          temperature: config.temperatura,
          maxOutputTokens: config.maxTokens,
          maxRetries: 0,
        },
      };
    } else {
      preparado = await preparar(agente, opciones);
    }
    const tiempo = AbortSignal.timeout(opciones.tiempoMaximoMs ?? 60_000);
    const senal = opciones.senal ? AbortSignal.any([opciones.senal, tiempo]) : tiempo;
    try {
      const resultado = await generateText({
        model: preparado.modelo,
        ...(preparado.system === undefined ? {} : { system: preparado.system }),
        messages: opciones.mensajes,
        ...preparado.ajustes,
        ...(opciones.maxTokens === undefined
          ? {}
          : {
              maxOutputTokens: Math.min(opciones.maxTokens, preparado.ajustes.maxOutputTokens),
            }),
        abortSignal: senal,
      });
      const respondio = preparado.modelo.respondio;
      if (!respondio) throw new ErrorDeIA('PROVEEDOR', 'La IA no respondió. Intente de nuevo.');
      return {
        texto: resultado.text,
        respondio,
        tokensEntrada: resultado.usage.inputTokens ?? 0,
        tokensSalida: resultado.usage.outputTokens ?? 0,
      };
    } catch (error) {
      if (ErrorDeIA.esInstancia(error)) throw error;
      if (senal.aborted) throw new ErrorDeIA('CANCELADA', 'Se canceló la llamada a la IA.');
      // Un error del SDK fuera del modelo (p. ej., mensajes mal formados): sin su contenido.
      throw new ErrorDeIA('PROVEEDOR', 'La IA no respondió. Intente de nuevo.');
    }
  }

  return { preparar, generarTexto };
}
