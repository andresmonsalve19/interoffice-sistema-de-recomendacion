import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { AgenteIA, ClientePrisma, EstadoPrompt, Prisma } from '@interoffice/db';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { noEncontrado, traducirErrorBd } from '../comun/bd.js';
import { ErrorApi } from '../comun/error-api.js';
import { PRISMA } from '../configuracion.js';
import { bloquearAgente } from './candado.js';

/** Huella del texto de un prompt: la auditoría dice qué versión exacta se activó sin copiarla. */
export const huellaPrompt = (contenido: string) =>
  createHash('sha256').update(contenido, 'utf8').digest('hex');

/** Tope de versiones del listado de un agente: el optimizador (fase 7) puede proponer muchas. */
export const TOPE_VERSIONES = 200;
/** Tope de borradores por agente: más no ayudan y llenarían el listado. */
export const TOPE_BORRADORES = 50;

const CAMPOS_LISTADO = {
  id: true,
  agente: true,
  version: true,
  estado: true,
  autor: true,
  createdAt: true,
} as const;

const NO_EXISTE = 'La versión del prompt no existe.';
const SOLO_BORRADOR = 'Solo se puede cambiar o borrar un borrador.';

/** Los campos auditados de una versión (con la huella del texto, nunca el texto). */
function fotoDe(fila: {
  agente: AgenteIA;
  version: number;
  estado: EstadoPrompt;
  autor: string;
  contenido: string;
}) {
  return {
    agente: fila.agente,
    version: fila.version,
    estado: fila.estado,
    autor: fila.autor,
    huella: huellaPrompt(fila.contenido),
  };
}

/**
 * Prompts versionados por agente (tarea 4.4, docs/04 §3). Una versión nueva nace BORRADOR;
 * se edita o se borra solo mientras lo sea. Activar una deja la anterior ARCHIVADA y apunta
 * la configuración del agente a la nueva, en una transacción. Una ACTIVA o ARCHIVADA no se
 * edita: queda como registro de lo que la IA usó. Las PROPUESTAS del optimizador (fase 7) se
 * aprueban por su propio flujo, con evaluación: aquí no se activan.
 */
@Injectable()
export class PromptsService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
  ) {}

  /** Las versiones, de la más nueva a la más vieja, y la activa aparte (puede quedar fuera). */
  async listar(agente: AgenteIA) {
    const [filas, activa] = await Promise.all([
      this.bd.promptVersion.findMany({
        where: { agente },
        orderBy: { version: 'desc' },
        take: TOPE_VERSIONES,
        select: CAMPOS_LISTADO,
      }),
      this.bd.promptVersion.findFirst({
        where: { agente, estado: 'ACTIVA' },
        select: CAMPOS_LISTADO,
      }),
    ]);
    return { filas, activa };
  }

  async detalle(id: string) {
    const fila = await this.bd.promptVersion.findUnique({
      where: { id },
      select: { ...CAMPOS_LISTADO, contenido: true },
    });
    if (!fila) throw noEncontrado(NO_EXISTE);
    return fila;
  }

  /** Un borrador nuevo, con el número siguiente al último del agente. */
  async crear(agente: AgenteIA, contenido: string, actor: Actor) {
    try {
      return await this.bd.$transaction(async (tx) => {
        await bloquearAgente(tx, agente);
        const borradores = await tx.promptVersion.count({ where: { agente, estado: 'BORRADOR' } });
        if (borradores >= TOPE_BORRADORES) {
          throw new ErrorApi(
            409,
            'demasiados_borradores',
            `Este agente ya tiene ${TOPE_BORRADORES} borradores. Borre alguno antes de crear otro.`,
          );
        }
        const ultima = await tx.promptVersion.findFirst({
          where: { agente },
          orderBy: { version: 'desc' },
          select: { version: true },
        });
        const nueva = await tx.promptVersion.create({
          data: { agente, version: (ultima?.version ?? 0) + 1, contenido, autor: 'HUMANO' },
          select: { ...CAMPOS_LISTADO, contenido: true },
        });
        await this.auditoria.registrarCambio(
          {
            ...actor,
            accion: 'prompt.creado',
            entidad: 'PromptVersion',
            entidadId: nueva.id,
            antes: null,
            despues: fotoDe(nueva),
          },
          tx,
        );
        return nueva;
      });
    } catch (error) {
      // Dos borradores a la vez para el mismo agente: el (agente, version) único deja uno.
      traducirErrorBd(error, {
        duplicado: 'Otra versión de este agente se creó al mismo tiempo. Intente de nuevo.',
      });
    }
  }

  async editar(id: string, contenido: string, actor: Actor) {
    return this.bd.$transaction(async (tx) => {
      const actual = await this.borradorParaCambiar(tx, id);
      const editada = await tx.promptVersion.update({
        where: { id },
        data: { contenido },
        select: { ...CAMPOS_LISTADO, contenido: true },
      });
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'prompt.editado',
          entidad: 'PromptVersion',
          entidadId: id,
          antes: fotoDe(actual),
          despues: fotoDe(editada),
        },
        tx,
      );
      return editada;
    });
  }

  async borrar(id: string, actor: Actor): Promise<void> {
    await this.bd.$transaction(async (tx) => {
      const actual = await this.borradorParaCambiar(tx, id);
      await tx.promptVersion.delete({ where: { id } });
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'prompt.borrado',
          entidad: 'PromptVersion',
          entidadId: id,
          antes: fotoDe(actual),
          despues: null,
        },
        tx,
      );
    });
  }

  /**
   * Activa un borrador o vuelve a una versión archivada. La que estaba activa queda
   * ARCHIVADA y la configuración del agente, si existe, apunta a la nueva. `huella` es la del
   * texto que vio quien activa: si el borrador cambió entre tanto (otra pestaña, otra sesión),
   * no se activa un texto que nadie revisó.
   */
  async activar(id: string, huella: string, actor: Actor) {
    try {
      return await this.bd.$transaction(async (tx) => {
        const agente = await tx.promptVersion.findUnique({
          where: { id },
          select: { agente: true },
        });
        if (!agente) throw noEncontrado(NO_EXISTE);
        // Un agente a la vez (ver `bloquearAgente`), y la fila bloqueada contra ediciones.
        await bloquearAgente(tx, agente.agente);
        await tx.$queryRaw`SELECT id FROM "PromptVersion" WHERE id = ${id}::uuid FOR UPDATE`;
        const elegida = await tx.promptVersion.findUnique({
          where: { id },
          select: { ...CAMPOS_LISTADO, contenido: true },
        });
        if (!elegida) throw noEncontrado(NO_EXISTE);
        if (huellaPrompt(elegida.contenido) !== huella) {
          throw new ErrorApi(
            409,
            'contenido_cambio',
            'El texto de esta versión cambió mientras la revisaba. Revíselo de nuevo antes de activarla.',
          );
        }
        if (elegida.estado === 'ACTIVA') {
          throw new ErrorApi(409, 'ya_activa', 'Esta versión ya es la activa.');
        }
        if (elegida.estado === 'DESCARTADA') {
          throw new ErrorApi(
            409,
            'descartada',
            'Esta propuesta del optimizador no mejoró el set dorado y no se puede activar.',
          );
        }
        if (elegida.estado === 'PROPUESTA') {
          throw new ErrorApi(
            409,
            'es_propuesta',
            'Una propuesta del optimizador se aprueba desde las propuestas, con su evaluación.',
          );
        }

        const anterior = await tx.promptVersion.findFirst({
          where: { agente: elegida.agente, estado: 'ACTIVA' },
          select: { ...CAMPOS_LISTADO, contenido: true },
        });
        if (anterior) {
          await tx.promptVersion.update({
            where: { id: anterior.id },
            data: { estado: 'ARCHIVADA' },
          });
          await this.auditoria.registrarCambio(
            {
              ...actor,
              accion: 'prompt.archivado',
              entidad: 'PromptVersion',
              entidadId: anterior.id,
              antes: fotoDe(anterior),
              despues: { estado: 'ARCHIVADA' },
            },
            tx,
          );
        }
        const activa = await tx.promptVersion.update({
          where: { id },
          data: { estado: 'ACTIVA' },
          select: CAMPOS_LISTADO,
        });
        await this.auditoria.registrarCambio(
          {
            ...actor,
            accion: 'prompt.activado',
            entidad: 'PromptVersion',
            entidadId: id,
            // La foto completa después (con la huella): dice qué texto exacto quedó activo.
            antes: { estado: elegida.estado },
            despues: fotoDe({ ...elegida, estado: 'ACTIVA' }),
          },
          tx,
        );

        const config = await tx.agentConfig.findUnique({
          where: { agente: elegida.agente },
          select: { id: true, promptVersionId: true },
        });
        if (config) {
          await tx.agentConfig.update({ where: { id: config.id }, data: { promptVersionId: id } });
          await this.auditoria.registrarCambio(
            {
              ...actor,
              accion: 'agente_ia.prompt_cambiado',
              entidad: 'AgentConfig',
              entidadId: config.id,
              antes: { promptVersionId: config.promptVersionId },
              despues: { promptVersionId: id },
            },
            tx,
          );
        }
        return activa;
      });
    } catch (error) {
      // Dos activaciones a la vez para el mismo agente: el índice de una sola ACTIVA deja una.
      traducirErrorBd(error, {
        duplicado: 'Otra versión de este agente se activó al mismo tiempo. Revise y repita.',
      });
    }
  }

  /** La versión, si existe y es un borrador; si no, 404 o 409. Bloquea la fila. */
  private async borradorParaCambiar(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT id FROM "PromptVersion" WHERE id = ${id}::uuid FOR UPDATE`;
    const actual = await tx.promptVersion.findUnique({
      where: { id },
      select: { ...CAMPOS_LISTADO, contenido: true },
    });
    if (!actual) throw noEncontrado(NO_EXISTE);
    if (actual.estado !== 'BORRADOR') throw new ErrorApi(409, 'no_es_borrador', SOLO_BORRADOR);
    return actual;
  }
}
