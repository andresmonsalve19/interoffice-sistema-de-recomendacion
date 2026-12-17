/**
 * Aviso a los admins cuando cambia el correo que recibe copia oculta de cada cotización
 * (docs/03 §30). Con una sesión de admin robada, alguien podría ponerse de copia y recibir las
 * cotizaciones aunque después se cierren las sesiones: el correo llega a todos los admins
 * activos, aunque nadie mire la auditoría. Solo lleva los correos enmascarados.
 *
 * La misma cola avisa cuando cambian en Configuración el contacto que ven los clientes o el
 * texto de un correo (ADR-042): solo los nombres de lo cambiado, nunca los valores.
 */
import type { ClientePrisma } from '@interoffice/db';
import { reportarError } from '@interoffice/shared/errores-remotos';
import {
  CAMPOS_AVISO_CONTACTO,
  type CampoAvisoContacto,
  COLA_AVISO_COPIA_COMERCIAL,
  CORREOS_EDITABLES,
  type IdCorreo,
  IDS_CORREOS,
  OPCIONES_COLA_AVISO_COPIA,
  type TrabajoAvisoAjustes,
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

const esquemaCopia = z.strictObject({ antes: enmascarado, despues: enmascarado });
const esquemaAjustes = z.discriminatedUnion('cambio', [
  z.strictObject({
    cambio: z.literal('contacto'),
    campos: z
      .array(z.enum(Object.keys(CAMPOS_AVISO_CONTACTO) as [CampoAvisoContacto]))
      .min(1)
      .max(4),
  }),
  z.strictObject({
    cambio: z.literal('correo'),
    correo: z.enum(IDS_CORREOS as unknown as [IdCorreo]),
    restaurado: z.boolean(),
  }),
]);
const esquemaTrabajo = z.union([esquemaCopia, esquemaAjustes]);

const REVISE =
  'Si no fue usted ni alguien de su equipo, entre al panel, revise Configuración y la\nauditoría (quién lo cambió y desde dónde), y cambie su contraseña.';

export function redactarAvisoAjustes(trabajo: TrabajoAvisoAjustes): Omit<AvisoAdmin, 'para'> {
  if (trabajo.cambio === 'contacto') {
    const nombres = [...new Set(trabajo.campos)].map((c) => CAMPOS_AVISO_CONTACTO[c]);
    const lista =
      nombres.length === 1
        ? nombres[0]!
        : `${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1]!}`;
    return {
      asunto: 'Cambió el contacto que ven los clientes',
      texto: [
        `Un admin cambió en el panel ${lista}.`,
        'Es lo que ven los clientes en el asesor, en los correos y en la cotización.',
        '',
        REVISE,
      ].join('\n'),
    };
  }
  const nombre = CORREOS_EDITABLES[trabajo.correo as IdCorreo].nombre;
  return {
    asunto: `Cambió el texto del correo «${nombre}»`,
    texto: [
      trabajo.restaurado
        ? `Un admin volvió al texto original del correo «${nombre}».`
        : `Un admin cambió en el panel el texto del correo «${nombre}».`,
      '',
      REVISE,
    ].join('\n'),
  };
}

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
  const datosAviso = trabajo.data;
  await enviador.enviar({
    para: admins.map((a) => a.email),
    ...('cambio' in datosAviso ? redactarAvisoAjustes(datosAviso) : redactarAvisoCopia(datosAviso)),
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
