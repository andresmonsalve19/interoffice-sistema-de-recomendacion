import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type ClientePrisma } from '@interoffice/db';
import {
  enmascararCorreo,
  GRUPOS_AJUSTES,
  type GrupoAjustes,
  type IdCorreo,
  IDS_CORREOS,
  NOMBRES_GRUPOS,
  type TextoCorreo,
  textoOriginal,
  textoVigente,
  valoresOriginales,
  valoresVigentes,
  type ValoresAjustes,
} from '@interoffice/shared';
import type { Actor } from '../auth-admin/guardia.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { ENTORNO, PRISMA, RELOJ, type Reloj } from '../configuracion.js';
import type { Entorno } from '../entorno.js';

/** Cuánto vale lo leído antes de volver a la BD: un cambio rige en todos lados en ese tiempo. */
export const VIGENCIA_CACHE_AJUSTES_MS = 15_000;

/** Llave del bloqueo de Postgres que ordena dos guardados del mismo ajuste a la vez. */
const BLOQUEO_AJUSTES = 4_005_007;

/** Los interruptores de la IA y su variable del `.env` (el freno). */
const INTERRUPTORES = {
  evaluador: 'EVALUADOR_ACTIVO',
  comentariosOptimizador: 'OPTIMIZADOR_COMENTARIOS',
  memoriaDesdeConversacion: 'MEMORIA_DESDE_CONVERSACION',
} as const;
export type InterruptorIa = keyof typeof INTERRUPTORES;

const claveCorreo = (id: IdCorreo) => `correo.${id}`;

/** Últimos 4 dígitos de un teléfono: la auditoría no guarda teléfonos completos. */
function enmascararTelefono(telefono: string): string {
  const digitos = telefono.replace(/\D/g, '');
  return `…${digitos.slice(-4)}`;
}

/**
 * Los ajustes de «Configuración» (etapa 7, ADR-042): los lee todo el sistema y los guarda el
 * panel con reautenticación, con el antes y el después en la auditoría. Lo leído se guarda en
 * memoria `VIGENCIA_CACHE_AJUSTES_MS`; el proceso que guarda lo olvida en el acto.
 */
@Injectable()
export class AjustesService {
  private readonly cache = new Map<string, { crudo: unknown; hasta: number }>();

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(ENTORNO)
    private readonly entorno: Pick<
      Entorno,
      'EVALUADOR_ACTIVO' | 'OPTIMIZADOR_COMENTARIOS' | 'MEMORIA_DESDE_CONVERSACION'
    >,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
  ) {}

  private async crudo(clave: string): Promise<unknown> {
    const ahora = this.reloj();
    const guardado = this.cache.get(clave);
    if (guardado && guardado.hasta > ahora) return guardado.crudo;
    const fila = await this.bd.ajuste.findUnique({ where: { clave }, select: { valor: true } });
    const crudo = fila?.valor ?? null;
    this.cache.set(clave, { crudo, hasta: ahora + VIGENCIA_CACHE_AJUSTES_MS });
    return crudo;
  }

  /** ¿El `.env` frena este interruptor? Si dice `no`, el panel no lo puede encender. */
  frenado(interruptor: InterruptorIa): boolean {
    return this.entorno[INTERRUPTORES[interruptor]] === 'no';
  }

  /** Los originales de un grupo: en la IA, el `.env` con `si` enciende de partida. */
  originales<G extends GrupoAjustes>(grupo: G): ValoresAjustes<G> {
    const originales = valoresOriginales(grupo);
    if (grupo !== 'ia') return originales;
    const ia = originales as ValoresAjustes<'ia'>;
    for (const [interruptor, variable] of Object.entries(INTERRUPTORES)) {
      ia[interruptor as InterruptorIa] = this.entorno[variable] === 'si';
    }
    return originales;
  }

  /** Los valores que rigen ahora. */
  async leer<G extends GrupoAjustes>(grupo: G): Promise<ValoresAjustes<G>> {
    const crudo = await this.crudo(grupo);
    const originales = this.originales(grupo) as Record<string, unknown>;
    // Lo que no se guardó toma el original de esta instancia (el de la IA depende del `.env`).
    const base = {
      ...originales,
      ...(crudo !== null && typeof crudo === 'object' ? crudo : {}),
    };
    const valores = valoresVigentes(grupo, base);
    if (grupo === 'ia') {
      const ia = valores as ValoresAjustes<'ia'>;
      for (const interruptor of Object.keys(INTERRUPTORES) as InterruptorIa[]) {
        if (this.frenado(interruptor)) ia[interruptor] = false;
      }
    }
    return valores;
  }

  /** ¿Está encendida esta función de la IA? (lo que leen el evaluador, el optimizador y la memoria). */
  async encendida(interruptor: InterruptorIa): Promise<boolean> {
    return (await this.leer('ia'))[interruptor];
  }

  async leerCorreo(id: IdCorreo): Promise<{ texto: TextoCorreo; editado: boolean }> {
    const crudo = await this.crudo(claveCorreo(id));
    const texto = textoVigente(id, crudo);
    return { texto, editado: esEditado(id, texto) };
  }

  /** Todo lo que muestra «Configuración». */
  async todo() {
    const grupos = Object.fromEntries(
      await Promise.all(NOMBRES_GRUPOS.map(async (g) => [g, await this.leer(g)] as const)),
    ) as { [G in GrupoAjustes]: ValoresAjustes<G> };
    const correos = Object.fromEntries(
      await Promise.all(IDS_CORREOS.map(async (id) => [id, await this.leerCorreo(id)] as const)),
    ) as Record<IdCorreo, { texto: TextoCorreo; editado: boolean }>;
    const frenos = Object.fromEntries(
      (Object.keys(INTERRUPTORES) as InterruptorIa[]).map((i) => [i, this.frenado(i)]),
    ) as Record<InterruptorIa, boolean>;
    return { grupos, correos, frenos };
  }

  /**
   * Guarda un grupo entero (ya validado). Un interruptor frenado por el `.env` no se enciende.
   * Devuelve los valores que rigen.
   */
  async guardar<G extends GrupoAjustes>(
    grupo: G,
    valores: ValoresAjustes<G>,
    actor: Actor,
  ): Promise<ValoresAjustes<G>> {
    if (grupo === 'ia') {
      const ia = valores as ValoresAjustes<'ia'>;
      for (const interruptor of Object.keys(INTERRUPTORES) as InterruptorIa[]) {
        if (ia[interruptor] && this.frenado(interruptor)) {
          throw new ErrorFrenado(interruptor);
        }
      }
    }
    const antes = await this.leer(grupo);
    await this.bd.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BLOQUEO_AJUSTES})`;
      await tx.ajuste.upsert({
        where: { clave: grupo },
        create: {
          clave: grupo,
          valor: valores as Prisma.InputJsonObject,
          updatedPorId: actor.actorId,
        },
        update: { valor: valores as Prisma.InputJsonObject, updatedPorId: actor.actorId },
      });
      await this.auditoria.registrarCambio(
        {
          actorId: actor.actorId,
          accion: 'ajustes.cambiados',
          entidad: 'Ajuste',
          entidadId: grupo,
          antes: paraAuditoria(grupo, antes),
          despues: paraAuditoria(grupo, valores),
          ip: actor.ip,
        },
        tx,
      );
    });
    this.cache.delete(grupo);
    return this.leer(grupo);
  }

  /** Guarda el texto de un correo (ya revisado con `problemasCorreo`). */
  async guardarCorreo(id: IdCorreo, texto: TextoCorreo, actor: Actor) {
    const antes = (await this.leerCorreo(id)).texto;
    const clave = claveCorreo(id);
    await this.bd.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BLOQUEO_AJUSTES})`;
      const valor = { asuntos: texto.asuntos, cuerpo: texto.cuerpo };
      await tx.ajuste.upsert({
        where: { clave },
        create: { clave, valor, updatedPorId: actor.actorId },
        update: { valor, updatedPorId: actor.actorId },
      });
      await this.auditoria.registrarCambio(
        {
          actorId: actor.actorId,
          accion: 'ajustes.correo_cambiado',
          entidad: 'Ajuste',
          entidadId: clave,
          antes: correoParaAuditoria(antes),
          despues: correoParaAuditoria(texto),
          ip: actor.ip,
        },
        tx,
      );
    });
    this.cache.delete(clave);
    return this.leerCorreo(id);
  }

  /** Vuelve al texto original: borra lo guardado (así sigue al original si el sistema lo cambia). */
  async restaurarCorreo(id: IdCorreo, actor: Actor) {
    const antes = (await this.leerCorreo(id)).texto;
    const clave = claveCorreo(id);
    await this.bd.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BLOQUEO_AJUSTES})`;
      const { count } = await tx.ajuste.deleteMany({ where: { clave } });
      if (count === 0) return;
      await this.auditoria.registrarCambio(
        {
          actorId: actor.actorId,
          accion: 'ajustes.correo_restaurado',
          entidad: 'Ajuste',
          entidadId: clave,
          antes: correoParaAuditoria(antes),
          despues: correoParaAuditoria(textoOriginal(id)),
          ip: actor.ip,
        },
        tx,
      );
    });
    this.cache.delete(clave);
    return this.leerCorreo(id);
  }
}

/** Un interruptor de la IA que el `.env` tiene en `no`. */
export class ErrorFrenado extends Error {
  constructor(readonly interruptor: InterruptorIa) {
    super(`El .env no deja encender ${interruptor}`);
  }
}

function esEditado(id: IdCorreo, texto: TextoCorreo): boolean {
  const original = textoOriginal(id);
  return (
    texto.cuerpo !== original.cuerpo || texto.asuntos.some((a, i) => a !== original.asuntos[i])
  );
}

/** Los correos y teléfonos de la empresa van enmascarados a la auditoría. */
function paraAuditoria(grupo: GrupoAjustes, valores: object): Record<string, unknown> {
  const foto: Record<string, unknown> = { ...valores };
  if (grupo !== 'empresa') return foto;
  const definiciones = GRUPOS_AJUSTES.empresa as Record<string, { correo?: true; telefono?: true }>;
  for (const [campo, valor] of Object.entries(foto)) {
    if (typeof valor !== 'string') continue;
    if (definiciones[campo]?.correo) foto[campo] = enmascararCorreo(valor);
    if (definiciones[campo]?.telefono) foto[campo] = enmascararTelefono(valor);
  }
  return foto;
}

function correoParaAuditoria(texto: TextoCorreo): Record<string, unknown> {
  const [asunto, asunto2, asunto3] = texto.asuntos;
  return { asunto, asunto2: asunto2 ?? null, asunto3: asunto3 ?? null, cuerpo: texto.cuerpo };
}
