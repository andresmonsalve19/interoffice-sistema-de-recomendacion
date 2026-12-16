/**
 * Aviso a los admins cuando cambia el correo que recibe copia oculta de cada cotización
 * (docs/03 §30). Con una sesión de admin robada, alguien podría ponerse de copia y recibir las
 * cotizaciones aunque después se cierren las sesiones: el correo llega a todos los admins
 * activos, aunque nadie mire la auditoría. Solo lleva los correos enmascarados.
 */
import type { ClientePrisma } from '@interoffice/db';
import { reportarError } from '@interoffice/shared/errores-remotos';
import {
  COLA_AVISO_COPIA_COMERCIAL,
  OPCIONES_COLA_AVISO_COPIA,
  type TrabajoAvisoCopiaComercial,
} from '@interoffice/shared';
import type { PgBoss } from 'pg-boss';
import { z } from 'zod';
import type { AvisoAdmin, EnviadorAvisos } from './alertas-gasto.js';

/** Un correo enmascarado (`a***@dominio`) o nadie; otra cosa no entra en el correo. */
const enmascarado = z
  .string()
  .max(254)
  .regex(/^[^\s@*]{0,2}\*{3}@[A-Za-z0-9.-]+$/)
  .nullable();

const esquemaTrabajo = z.strictObject({ antes: enmascarado, despues: enmascarado });

export function redactarAvisoCopia(trabajo: TrabajoAvisoCopiaComercial): Omit<AvisoAdmin, 'para'> {
  const nombre = (valor: string | null) => valor ?? 'nadie';
  return {
    asunto: 'Cambió el correo que recibe copia de las cotizaciones',
    texto: [
      'Un admin cambió en el panel el correo que recibe copia oculta de cada cotización.',
      '',
      `Antes: ${nombre(trabajo.antes)}`,
      `Ahora: ${nombre(trabajo.despues)}`,
      '',
      'Si no fue usted ni alguien de su equipo, entre al panel, revise Configuración y la',
      'auditoría (quién lo cambió y desde dónde), y cambie su contraseña.',
    ].join('\n'),
  };
}

export type ResultadoAvisoCopia =
  { estado: 'ENVIADO'; admins: number } | { estado: 'SIN_DESTINATARIOS' } | { estado: 'INVALIDO' };

export async function avisarCambioCopia(
  bd: Pick<ClientePrisma, 'adminUser'>,
  enviador: EnviadorAvisos,
  datos: unknown,
): Promise<ResultadoAvisoCopia> {
  const trabajo = esquemaTrabajo.safeParse(datos);
  if (!trabajo.success) return { estado: 'INVALIDO' };
  const admins = await bd.adminUser.findMany({
    where: { activo: true },
    select: { email: true },
    orderBy: { email: 'asc' },
  });
  if (admins.length === 0) return { estado: 'SIN_DESTINATARIOS' };
  await enviador.enviar({
    para: admins.map((a) => a.email),
    ...redactarAvisoCopia(trabajo.data),
  });
  return { estado: 'ENVIADO', admins: admins.length };
}

async function asegurarCola(boss: PgBoss) {
  if (!(await boss.getQueue(COLA_AVISO_COPIA_COMERCIAL))) {
    const creada = await boss
      .createQueue(COLA_AVISO_COPIA_COMERCIAL, OPCIONES_COLA_AVISO_COPIA)
      .then(() => true)
      .catch(async (error: unknown) => {
        if (!(await boss.getQueue(COLA_AVISO_COPIA_COMERCIAL))) throw error;
        return false;
      });
    if (creada) return;
  }
  await boss.updateQueue(COLA_AVISO_COPIA_COMERCIAL, OPCIONES_COLA_AVISO_COPIA);
}

/** La cola del aviso: un error del SMTP lanza, y pg-boss lo reintenta (`OPCIONES_COLA_AVISO_COPIA`). */
export async function iniciarAvisoCopia(
  boss: PgBoss,
  bd: ClientePrisma,
  enviador: EnviadorAvisos,
  log: (texto: string) => void,
) {
  await asegurarCola(boss);
  await boss.work<TrabajoAvisoCopiaComercial>(
    COLA_AVISO_COPIA_COMERCIAL,
    { localConcurrency: 1 },
    async (trabajos) => {
      for (const trabajo of trabajos) {
        try {
          const r = await avisarCambioCopia(bd, enviador, trabajo.data);
          if (r.estado === 'ENVIADO') log(`[comercial] aviso de la copia a ${r.admins} admins.`);
          if (r.estado === 'SIN_DESTINATARIOS')
            log('[comercial] cambió la copia y no hay admins activos.');
          if (r.estado === 'INVALIDO') log('[comercial] aviso de la copia con datos inválidos.');
        } catch (error) {
          log(`[comercial] no se pudo enviar el aviso de la copia: ${nombreError(error)}`);
          reportarError(error, { cola: COLA_AVISO_COPIA_COMERCIAL });
          throw error;
        }
      }
    },
  );
}

/** Solo el tipo y el código: el mensaje del SMTP puede traer correos o la URL. */
function nombreError(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const codigo = (error as { code?: unknown }).code;
  return typeof codigo === 'string' ? `${error.name} ${codigo}` : error.name;
}
