import {
  AGENTES_CONVERSACIONALES,
  PROMPT_EVALUADOR,
  PROMPT_OPTIMIZADOR,
  PROMPTS_INICIALES,
} from '@interoffice/ai';
import type { AgenteIA, ClientePrisma, Prisma } from '@interoffice/db';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { bloquearAgente } from './candado.js';
import { huellaPrompt } from './prompts.service.js';

/**
 * Los prompts iniciales de los agentes (tarea 5.3, ADR-018), desde la consola. A un agente sin
 * ninguna versión le crea la versión 1 con el texto de `PROMPTS_INICIALES` (y los del evaluador,
 * tarea 7.1, y el optimizador, tarea 7.3); con `activar`, la deja ACTIVA y la ata a la
 * configuración del agente si existe. Un agente que ya tiene versiones no se toca: sus cambios
 * van por el panel. Queda en la auditoría como acción del sistema.
 */

export type ResultadoPromptInicial =
  | { agente: AgenteIA; accion: 'creado' | 'activado'; version: number }
  | { agente: AgenteIA; accion: 'omitido'; motivo: 'ya_tiene_versiones' };

const ACTOR_SISTEMA = { actorId: null, ip: null } as const;

const INICIALES = {
  ...PROMPTS_INICIALES,
  EVALUADOR: PROMPT_EVALUADOR,
  OPTIMIZADOR: PROMPT_OPTIMIZADOR,
};
type AgenteConInicial = keyof typeof INICIALES;
const AGENTES_CON_INICIAL: AgenteConInicial[] = [
  ...AGENTES_CONVERSACIONALES,
  'EVALUADOR',
  'OPTIMIZADOR',
];

export async function cargarPromptsIniciales(
  prisma: ClientePrisma,
  { activar }: { activar: boolean },
): Promise<ResultadoPromptInicial[]> {
  const auditoria = new AuditoriaService(prisma);
  const resultados: ResultadoPromptInicial[] = [];
  for (const agente of AGENTES_CON_INICIAL) {
    resultados.push(await prisma.$transaction((tx) => cargarUno(tx, auditoria, agente, activar)));
  }
  return resultados;
}

async function cargarUno(
  tx: Prisma.TransactionClient,
  auditoria: AuditoriaService,
  agente: AgenteConInicial,
  activar: boolean,
): Promise<ResultadoPromptInicial> {
  await bloquearAgente(tx, agente);
  if ((await tx.promptVersion.count({ where: { agente } })) > 0) {
    return { agente, accion: 'omitido', motivo: 'ya_tiene_versiones' };
  }
  const contenido = INICIALES[agente];
  const estado = activar ? 'ACTIVA' : 'BORRADOR';
  const nueva = await tx.promptVersion.create({
    data: { agente, version: 1, contenido, estado, autor: 'HUMANO' },
    select: { id: true, version: true },
  });
  const foto = { agente, version: 1, estado, autor: 'HUMANO', huella: huellaPrompt(contenido) };
  await auditoria.registrarCambio(
    {
      ...ACTOR_SISTEMA,
      accion: activar ? 'prompt.activado' : 'prompt.creado',
      entidad: 'PromptVersion',
      entidadId: nueva.id,
      antes: null,
      despues: foto,
    },
    tx,
  );
  if (activar) {
    const config = await tx.agentConfig.findUnique({
      where: { agente },
      select: { id: true, promptVersionId: true },
    });
    if (config) {
      await tx.agentConfig.update({
        where: { id: config.id },
        data: { promptVersionId: nueva.id },
      });
      await auditoria.registrarCambio(
        {
          ...ACTOR_SISTEMA,
          accion: 'agente_ia.prompt_cambiado',
          entidad: 'AgentConfig',
          entidadId: config.id,
          antes: { promptVersionId: config.promptVersionId },
          despues: { promptVersionId: nueva.id },
        },
        tx,
      );
    }
  }
  return { agente, accion: activar ? 'activado' : 'creado', version: nueva.version };
}
