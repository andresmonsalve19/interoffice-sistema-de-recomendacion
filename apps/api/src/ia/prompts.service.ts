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
  // Cuándo dejó de ser la activa: el panel la muestra al ofrecer «volver atrás» (ADR-028).
  archivadaAt: true,
} as const;

const NO_EXISTE = 'La versión del prompt no existe.';
// Dos activaciones a la vez para el mismo agente: el índice de una sola ACTIVA deja una.
const ACTIVADA_A_LA_VEZ = 'Otra versión de este agente se activó al mismo tiempo. Revise y repita.';
const SOLO_BORRADOR = 'Solo se puede cambiar o borrar un borrador.';

/**
 * La versión a la que «volver atrás» lleva (tarea 7.4): la archivada más reciente. Las de antes
 * de la 7.4 no tienen la hora: van después, de la versión más alta a la más baja.
 */
export function versionAnterior(
  bd: Pick<Prisma.TransactionClient, 'promptVersion'>,
  agente: AgenteIA,
) {
  return bd.promptVersion.findFirst({
    where: { agente, estado: 'ARCHIVADA' },
    orderBy: [{ archivadaAt: { sort: 'desc', nulls: 'last' } }, { version: 'desc' }],
    select: CAMPOS_LISTADO,
  });
}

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
 * aprueban por su propio flujo, con evaluación (`PropuestasService`, 7.4).
 */
@Injectable()
export class PromptsService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
  ) {}

  /**
   * Las versiones, de la más nueva a la más vieja; la activa aparte (puede quedar fuera) y la
   * `anterior`: la que «volver atrás» activaría (tarea 7.4), o `null`.
   */
  async listar(agente: AgenteIA) {
    const [filas, activa, anterior] = await Promise.all([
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
      versionAnterior(this.bd, agente),
    ]);
    return { filas, activa, anterior };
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
   * Activa un borrador o vuelve a una versión archivada. `huella` es la del texto que vio quien
   * activa: si el borrador cambió entre tanto (otra pestaña, otra sesión), no se activa un texto
   * que nadie revisó.
   */
  async activar(id: string, huella: string, actor: Actor) {
    try {
      return await this.bd.$transaction(async (tx) => {
        const agente = await tx.promptVersion.findUnique({
          where: { id },
          select: { agente: true },
        });
        if (!agente) throw noEncontrado(NO_EXISTE);
        // Un agente a la vez (ver `bloquearAgente`).
        await bloquearAgente(tx, agente.agente);
        return this.activarEn(tx, id, huella, actor);
      });
    } catch (error) {
      traducirErrorBd(error, { duplicado: ACTIVADA_A_LA_VEZ });
    }
  }

  /**
   * Vuelve a la versión anterior del agente en un clic (tarea 7.4): la archivada más reciente.
   * `activaId` y `anteriorId` son las que vio quien pide volver: si otra activación pasó entre
   * tanto, no se vuelve a algo que nadie eligió. Una archivada no cambia: no hace falta huella.
   */
  async volverAtras(agente: AgenteIA, activaId: string, anteriorId: string, actor: Actor) {
    try {
      return await this.bd.$transaction(async (tx) => {
        await bloquearAgente(tx, agente);
        const activa = await tx.promptVersion.findFirst({
          where: { agente, estado: 'ACTIVA' },
          select: { id: true, version: true },
        });
        const anterior = await versionAnterior(tx, agente);
        if (activa?.id !== activaId || anterior?.id !== anteriorId) {
          throw new ErrorApi(
            409,
            'version_cambio',
            'Las versiones de este agente cambiaron mientras las revisaba. Revíselas de nuevo.',
          );
        }
        const elegida = await tx.promptVersion.findUniqueOrThrow({
          where: { id: anteriorId },
          select: { contenido: true },
        });
        const resultado = await this.activarEn(
          tx,
          anteriorId,
          huellaPrompt(elegida.contenido),
          actor,
        );
        await this.auditoria.registrarCambio(
          {
            ...actor,
            accion: 'prompt.vuelto_atras',
            entidad: 'PromptVersion',
            entidadId: anteriorId,
            // Sobre la versión a la que se volvió; la que se deja queda en `prompt.archivado`.
            antes: { agente, version: anterior.version, estado: 'ARCHIVADA' },
            despues: { agente, version: anterior.version, estado: 'ACTIVA' },
          },
          tx,
        );
        return resultado;
      });
    } catch (error) {
      traducirErrorBd(error, { duplicado: ACTIVADA_A_LA_VEZ });
    }
  }

  /**
   * La activación, dentro de una transacción (toma el candado del agente si no lo tiene). La que estaba
   * activa queda ARCHIVADA (con la hora, para «volver atrás») y la configuración del agente, si
   * existe, apunta a la nueva. Una PROPUESTA del optimizador solo se activa con `propuesta`: la
   * aprobación (`PropuestasService`) revisa antes que su medición siga valiendo.
   */
  async activarEn(
    tx: Prisma.TransactionClient,
    id: string,
    huella: string,
    actor: Actor,
    opciones: { propuesta?: boolean } = {},
  ) {
    // El candado del agente aunque quien llama ya lo tenga (se puede tomar de nuevo en la misma
    // transacción): así nadie activa sin él.
    const deAgente = await tx.promptVersion.findUnique({ where: { id }, select: { agente: true } });
    if (!deAgente) throw noEncontrado(NO_EXISTE);
    await bloquearAgente(tx, deAgente.agente);
    // La fila bloqueada contra ediciones.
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
        'Esta propuesta del optimizador se descartó y no se puede activar.',
      );
    }
    if (elegida.estado === 'PROPUESTA' && !opciones.propuesta) {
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
        data: { estado: 'ARCHIVADA', archivadaAt: new Date() },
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
