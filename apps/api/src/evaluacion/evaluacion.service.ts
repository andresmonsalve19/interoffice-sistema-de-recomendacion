import { randomBytes, randomInt } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ResumenTurno } from '../asesor/chat/chat.service.js';
import { ChatService } from '../asesor/chat/chat.service.js';
import type { ClientePrisma, Prisma } from '@interoffice/db';
import { PRISMA } from '../configuracion.js';
import type { SesionValidada } from '../sesion-cliente/sesion-cliente.service.js';
import {
  calificar,
  type Calificacion,
  type LineaObservada,
  puntaje,
  type TurnoObservado,
} from './calificar.js';
import { type CasoDorado, PUNTAJE_MINIMO, SET_DORADO } from './set-dorado.js';

/**
 * Corre el set dorado contra el chat de verdad (tarea 5.3, ADR-018): cada caso en una sesión
 * efímera de la lista que pide, los turnos uno tras otro por el mismo `ChatService` del cliente,
 * y al final el carrito. Lo que gasta se mide como cualquier conversación (`UsageEvent`); las
 * conversaciones, la sesión y el cliente de la lista 2 se borran al terminar (el gasto queda,
 * sin conversación). El resultado se guarda en `EvalRun` contra el prompt activo del asesor.
 *
 * Si una corrida anterior murió sin limpiar (se cayó el proceso), lo que dejó se borra al
 * empezar la siguiente: los clientes y las sesiones de la evaluación con más de un día.
 * El inicio y el final quedan en la auditoría.
 */

export interface ResultadoCaso extends Calificacion {
  id: string;
  titulo: string;
  turnos: {
    cliente: string;
    asesor: string;
    /** `AGENTE:herramienta {entrada}`, con la entrada recortada (para revisar el caso). */
    herramientas: string[];
  }[];
  carrito: LineaObservada[];
  tokensEntrada: number;
  tokensSalida: number;
  /** Si el caso no se pudo correr (p. ej. el asesor sin configurar). */
  error?: string;
}

export interface ResultadoEvaluacion {
  evalRunId: string | null;
  promptVersionId: string | null;
  puntaje: number;
  aprobado: boolean;
  casos: ResultadoCaso[];
}

export interface OpcionesEvaluacion {
  /** Solo estos casos (por id). Por defecto, todos. */
  casos?: readonly string[];
  /** Casos a la vez, cada uno en su sesión. Por defecto 3. */
  concurrencia?: number;
  /** No guardar el `EvalRun` (para probar casos sueltos). */
  sinGuardar?: boolean;
  /** Se llama al terminar cada caso. */
  alTerminarCaso?: (resultado: ResultadoCaso) => void;
}

const VIGENCIA_SESION_MS = 60 * 60 * 1000;
/** Lo que deja una corrida que murió se reconoce por esto (y por ser más viejo que un día). */
const NOMBRE_CLIENTE = 'Evaluación del set dorado';
const CORREO_CLIENTE = 'set-dorado@evaluacion.invalid';
const PREFIJO_SESION = 'evaluacion:';
const EDAD_HUERFANO_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class EvaluacionService {
  private readonly registro = new Logger(EvaluacionService.name);
  /** Corta los casos en curso (Ctrl+C): cada uno limpia lo suyo al salir. */
  private readonly cancelacion = new AbortController();

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(ChatService) private readonly chat: ChatService,
  ) {}

  async evaluar(
    opciones: OpcionesEvaluacion = {},
    set: readonly CasoDorado[] = SET_DORADO,
  ): Promise<ResultadoEvaluacion> {
    const casos = opciones.casos ? set.filter((c) => opciones.casos?.includes(c.id)) : set;
    const desconocidos = (opciones.casos ?? []).filter((id) => !set.some((c) => c.id === id));
    if (desconocidos.length > 0) throw new Error(`Casos desconocidos: ${desconocidos.join(', ')}`);

    const listas = await this.listas();
    await this.limpiarHuerfanos();
    await this.auditar('evaluacion.iniciada', { casos: casos.length });
    // En el orden del set, no en el de terminación.
    const resultados: (ResultadoCaso & { promptVersionId: string | null })[] = [];
    let siguiente = 0;
    const concurrencia = Math.max(1, Math.min(opciones.concurrencia ?? 3, 10));
    // allSettled: si un trabajador falla, los otros terminan (y limpian) antes de seguir.
    const trabajadores = await Promise.allSettled(
      Array.from({ length: Math.min(concurrencia, casos.length) }, async () => {
        for (let i = siguiente++; i < casos.length; i = siguiente++) {
          if (this.cancelacion.signal.aborted) return;
          const resultado = await this.correrCaso(casos[i] as CasoDorado, listas);
          resultados[i] = resultado;
          opciones.alTerminarCaso?.(resultado);
        }
      }),
    );
    const fallo = trabajadores.find((t) => t.status === 'rejected');
    if (fallo) {
      const error: unknown = fallo.reason;
      await this.auditar('evaluacion.fallida', {
        terminados: resultados.filter(Boolean).length,
        error: error instanceof Error ? error.name : 'Error',
      });
      throw error;
    }
    if (this.cancelacion.signal.aborted) {
      await this.auditar('evaluacion.cancelada', { terminados: resultados.filter(Boolean).length });
      throw new EvaluacionCancelada();
    }

    const valor = puntaje(resultados);
    const promptVersionId = resultados.find((r) => r.promptVersionId)?.promptVersionId ?? null;
    const sinVersion = resultados.map(({ promptVersionId: _, ...resto }) => resto);
    let evalRunId: string | null = null;
    if (!opciones.sinGuardar && promptVersionId) {
      const fila = await this.bd.evalRun.create({
        data: {
          promptVersionId,
          puntaje: valor,
          resultados: JSON.parse(
            JSON.stringify({ total: sinVersion.length, casos: sinVersion }),
          ) as Prisma.InputJsonValue,
        },
        select: { id: true },
      });
      evalRunId = fila.id;
    }
    await this.auditar('evaluacion.terminada', {
      casos: sinVersion.length,
      puntaje: valor,
      evalRunId,
    });
    return {
      evalRunId,
      promptVersionId,
      puntaje: valor,
      aprobado: valor >= PUNTAJE_MINIMO,
      casos: sinVersion,
    };
  }

  /**
   * Corta la corrida: los casos en curso se interrumpen y limpian; los demás no empiezan. Es
   * para la consola (un proceso, una corrida): después, este servicio ya no corre más casos.
   */
  cancelar(): void {
    this.cancelacion.abort();
  }

  /**
   * Borra lo que dejó una corrida que murió sin limpiar (más de un día de viejo). Se borran las
   * conversaciones antes que la sesión; una que haya quedado sin sesión (`clientSessionId` en
   * null) no se distingue de la de un cliente real y no se toca.
   */
  private async limpiarHuerfanos(): Promise<void> {
    const antes = new Date(Date.now() - EDAD_HUERFANO_MS);
    const clientes = await this.bd.client.findMany({
      where: {
        esPrueba: true,
        nombre: NOMBRE_CLIENTE,
        email: CORREO_CLIENTE,
        createdAt: { lt: antes },
      },
      select: { id: true },
    });
    const sesiones = await this.bd.clientSession.findMany({
      where: {
        tokenHash: { startsWith: PREFIJO_SESION },
        createdAt: { lt: antes },
        OR: [{ clientId: null }, { clientId: { in: clientes.map((c) => c.id) } }],
      },
      select: { id: true },
    });
    if (clientes.length === 0 && sesiones.length === 0) return;
    const ids = sesiones.map((s) => s.id);
    await this.bd.conversation.deleteMany({ where: { clientSessionId: { in: ids } } });
    await this.bd.clientSession.deleteMany({ where: { id: { in: ids } } });
    await this.bd.client.deleteMany({ where: { id: { in: clientes.map((c) => c.id) } } });
    this.registro.warn({
      evento: 'evaluacion.huerfanos_borrados',
      clientes: clientes.length,
      sesiones: sesiones.length,
    });
  }

  /** Sin actor: la corre la consola, no un admin del panel. */
  private async auditar(accion: string, despues: Prisma.InputJsonObject): Promise<void> {
    await this.bd.auditLog.create({
      data: {
        actorId: null,
        accion,
        entidad: 'EvalRun',
        despues: { origen: 'consola', ...despues },
      },
    });
  }

  private async listas(): Promise<{ 1: string; 2: string }> {
    const filas = await this.bd.priceList.findMany({
      where: { numero: { in: [1, 2] } },
      select: { id: true, numero: true, esDefault: true },
    });
    const uno = filas.find((f) => f.numero === 1);
    const dos = filas.find((f) => f.numero === 2);
    if (!uno?.esDefault || !dos) throw new Error('Faltan las listas 1 (por defecto) y 2.');
    return { 1: uno.id, 2: dos.id };
  }

  private async correrCaso(
    caso: CasoDorado,
    listas: { 1: string; 2: string },
  ): Promise<ResultadoCaso & { promptVersionId: string | null }> {
    let abierta: { sesion: SesionValidada; clienteId: string | null } | undefined;
    // `fin` se cumple cuando la respuesta quedó guardada: al salir no queda nada del caso en curso.
    const turnos: TurnoObservado[] = [];
    const resumenes: ResumenTurno[] = [];
    const conversaciones = new Set<string>();
    let promptVersionId: string | null = null;
    let conversacionId: string | undefined;
    let error: string | undefined;
    try {
      abierta = await this.abrirSesion(caso.lista, listas);
      const { sesion } = abierta;
      for (const mensaje of caso.turnos) {
        // Cancelada la corrida, no se abre otro turno del caso.
        if (this.cancelacion.signal.aborted) break;
        const turno = await this.chat.iniciar(
          sesion,
          { conversacionId, mensaje },
          this.cancelacion.signal,
        );
        conversacionId = turno.conversacionId;
        conversaciones.add(turno.conversacionId);
        promptVersionId = turno.promptVersionId;
        const resumen = await turno.fin;
        resumenes.push(resumen);
        turnos.push(observar(resumen));
        if (resumen.interrumpido) break;
      }
      const carrito = await this.carrito(sesion.id);
      const calificacion = calificar(caso, { turnos, carrito });
      return {
        id: caso.id,
        titulo: caso.titulo,
        ...calificacion,
        turnos: turnos.map((t, i) => ({
          cliente: caso.turnos[i] ?? '',
          asesor: t.texto,
          herramientas: t.llamadas.map(
            (l) => `${l.agente}:${l.herramienta} ${recortar(JSON.stringify(l.entrada) ?? '')}`,
          ),
        })),
        carrito,
        tokensEntrada: resumenes.reduce((s, r) => s + r.tokensEntrada, 0),
        tokensSalida: resumenes.reduce((s, r) => s + r.tokensSalida, 0),
        promptVersionId,
      };
    } catch (e) {
      error = e instanceof Error ? e.name : 'Error';
      this.registro.warn({ evento: 'evaluacion.caso_fallo', caso: caso.id, error });
      return {
        id: caso.id,
        titulo: caso.titulo,
        aprobado: false,
        fallas: ['error'],
        error,
        turnos: [],
        carrito: [],
        tokensEntrada: 0,
        tokensSalida: 0,
        promptVersionId,
      };
    } finally {
      if (abierta) await this.cerrar(abierta.sesion.id, abierta.clienteId, [...conversaciones]);
    }
  }

  /** Una sesión efímera de la lista del caso; la 2 con un cliente de prueba ya verificado. */
  private async abrirSesion(
    lista: 1 | 2,
    listas: { 1: string; 2: string },
  ): Promise<{ sesion: SesionValidada; clienteId: string | null }> {
    const priceListId = listas[lista];
    const ahora = new Date();
    let clienteId: string | null = null;
    if (lista === 2) {
      const cliente = await this.bd.client.create({
        data: {
          tipo: 'EMPRESA',
          tipoDoc: 'CE',
          // CE con 15 dígitos y prefijo 9: fuera del rango de un documento real de prueba.
          documento: `9${String(randomInt(0, 1e14)).padStart(14, '0')}`,
          nombre: NOMBRE_CLIENTE,
          email: CORREO_CLIENTE,
          priceListId,
          origen: 'ADMIN',
          esPrueba: true,
        },
        select: { id: true },
      });
      clienteId = cliente.id;
    }
    const fila = await this.bd.clientSession.create({
      data: {
        clientId: clienteId,
        priceListId,
        otpVerificadoAt: lista === 2 ? ahora : null,
        tokenHash: `${PREFIJO_SESION}${randomBytes(24).toString('hex')}`,
        expiresAt: new Date(ahora.getTime() + VIGENCIA_SESION_MS),
        ipHash: 'evaluacion',
      },
      select: { id: true },
    });
    return {
      sesion: { id: fila.id, priceListId, clienteVerificadoId: clienteId },
      clienteId,
    };
  }

  private async carrito(sessionId: string): Promise<LineaObservada[]> {
    const filas = await this.bd.cartItem.findMany({
      where: { sessionId },
      orderBy: { createdAt: 'asc' },
      select: {
        cantidad: true,
        producto: { select: { referencia: true } },
        paquete: { select: { nombre: true } },
      },
    });
    return filas.map((f) => ({
      referencia: f.producto?.referencia ?? f.paquete?.nombre ?? '',
      cantidad: f.cantidad,
    }));
  }

  /** Borra lo que creó el caso. El gasto (`UsageEvent`) queda, sin conversación. */
  private async cerrar(
    sessionId: string,
    clienteId: string | null,
    conversaciones: string[],
  ): Promise<void> {
    try {
      await this.bd.conversation.deleteMany({ where: { id: { in: conversaciones } } });
      // El carrito se va con la sesión, y la sesión con el cliente.
      if (clienteId) await this.bd.client.delete({ where: { id: clienteId } });
      else await this.bd.clientSession.delete({ where: { id: sessionId } });
    } catch (e) {
      this.registro.error({
        evento: 'evaluacion.limpieza_fallo',
        sesion: sessionId,
        error: e instanceof Error ? e.name : 'Error',
      });
    }
  }
}

/** La corrida se cortó con `cancelar()` (Ctrl+C): no hay puntaje. */
export class EvaluacionCancelada extends Error {
  override readonly name = 'EvaluacionCancelada';
}

function observar(resumen: ResumenTurno): TurnoObservado {
  return {
    texto: resumen.texto,
    interrumpido: resumen.interrumpido,
    llamadas: [
      ...resumen.llamadas.map((l) => ({
        agente: 'ASESOR',
        herramienta: l.herramienta,
        entrada: l.entrada,
      })),
      ...resumen.subagentes.flatMap((r) =>
        r.llamadas.map((l) => ({
          agente: r.agente,
          herramienta: l.herramienta,
          entrada: l.entrada,
        })),
      ),
    ],
    delegaciones: resumen.subagentes.map((r) => ({ agente: r.agente, error: r.error })),
    hallazgos: resumen.hallazgos,
  };
}

const MAX_ENTRADA = 200;

function recortar(texto: string): string {
  return texto.length > MAX_ENTRADA ? `${texto.slice(0, MAX_ENTRADA)}…` : texto;
}
