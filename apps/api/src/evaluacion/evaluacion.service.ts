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

@Injectable()
export class EvaluacionService {
  private readonly registro = new Logger(EvaluacionService.name);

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
    // En el orden del set, no en el de terminación.
    const resultados: (ResultadoCaso & { promptVersionId: string | null })[] = [];
    let siguiente = 0;
    const concurrencia = Math.max(1, Math.min(opciones.concurrencia ?? 3, 10));
    await Promise.all(
      Array.from({ length: Math.min(concurrencia, casos.length) }, async () => {
        for (let i = siguiente++; i < casos.length; i = siguiente++) {
          const resultado = await this.correrCaso(casos[i] as CasoDorado, listas);
          resultados[i] = resultado;
          opciones.alTerminarCaso?.(resultado);
        }
      }),
    );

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
    return {
      evalRunId,
      promptVersionId,
      puntaje: valor,
      aprobado: valor >= PUNTAJE_MINIMO,
      casos: sinVersion,
    };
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
    const { sesion, clienteId } = await this.abrirSesion(caso.lista, listas);
    // `fin` se cumple cuando la respuesta quedó guardada: al salir no queda nada del caso en curso.
    const turnos: TurnoObservado[] = [];
    const resumenes: ResumenTurno[] = [];
    const conversaciones = new Set<string>();
    let promptVersionId: string | null = null;
    let conversacionId: string | undefined;
    let error: string | undefined;
    try {
      for (const mensaje of caso.turnos) {
        const turno = await this.chat.iniciar(
          sesion,
          { conversacionId, mensaje },
          new AbortController().signal,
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
      await this.cerrar(sesion.id, clienteId, [...conversaciones]);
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
          nombre: 'Evaluación del set dorado',
          email: 'set-dorado@evaluacion.invalid',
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
        tokenHash: `evaluacion:${randomBytes(24).toString('hex')}`,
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
  };
}

const MAX_ENTRADA = 200;

function recortar(texto: string): string {
  return texto.length > MAX_ENTRADA ? `${texto.slice(0, MAX_ENTRADA)}…` : texto;
}
