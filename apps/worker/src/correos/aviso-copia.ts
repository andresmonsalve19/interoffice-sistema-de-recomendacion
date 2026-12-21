/**
 * Aviso a los admins cuando cambia algo sensible de Configuración (docs/03 §30): el contacto que
 * ven los clientes o el texto de un correo (ADR-042), con solo los nombres de lo cambiado, y a
 * quién más llega un correo (ADR-050), con los correos enmascarados. Con una sesión de admin
 * robada, alguien podría ponerse de copia y recibir las cotizaciones aunque después se cierren
 * las sesiones: el correo llega a todos los admins activos, aunque nadie mire la auditoría.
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
  type DestinosCorreo,
  MAX_DESTINOS_CORREO,
  TEXTOS_LEGALES,
  TIPOS_TEXTO_LEGAL,
  OPCIONES_COLA_AVISO_COPIA,
  type TrabajoAvisoAjustes,
} from '@interoffice/shared';
import type { PgBoss } from 'pg-boss';
import { z } from 'zod';
import type { AvisoAdmin, EnviadorAvisos } from './alertas-gasto.js';

/** Un correo enmascarado (`a***@dominio`); otra cosa no entra en el correo. */
const enmascarado = z
  .string()
  .max(254)
  .regex(/^[^\s@*]{0,2}\*{3}@[A-Za-z0-9.-]+$/);
const listaEnmascarada = z.array(enmascarado).max(MAX_DESTINOS_CORREO);
const destinos = z.strictObject({
  para: listaEnmascarada,
  cc: listaEnmascarada,
  cco: listaEnmascarada,
});

const esquemaTrabajo = z.discriminatedUnion('cambio', [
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
  z.strictObject({
    cambio: z.literal('destinos'),
    correo: z.enum(IDS_CORREOS as unknown as [IdCorreo]),
    antes: destinos,
    despues: destinos,
  }),
  z.strictObject({
    cambio: z.literal('texto_legal'),
    tipo: z.enum(TIPOS_TEXTO_LEGAL),
    version: z.string().regex(/^[0-9.-]{10,64}$/),
  }),
]);

const REVISE =
  'Si no fue usted ni alguien de su equipo, entre al panel, revise Configuración y la\nauditoría (quién lo cambió y desde dónde), y cambie su contraseña.';

function renglonesDestinos({ para, cc, cco }: DestinosCorreo): string[] {
  const lista = (correos: string[]) => (correos.length === 0 ? 'nadie' : correos.join(', '));
  return [
    `- Para (los agregados): ${lista(para)}`,
    `- Copia: ${lista(cc)}`,
    `- Copia oculta: ${lista(cco)}`,
  ];
}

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
  if (trabajo.cambio === 'texto_legal') {
    const { nombre } = TEXTOS_LEGALES[trabajo.tipo];
    return {
      asunto: `Se publicó una versión nueva: ${nombre}`,
      texto: [
        `Un admin publicó en el panel la versión ${trabajo.version} de «${nombre}».`,
        'Es el texto que ven desde ahora los clientes en el asesor.',
        '',
        REVISE,
      ].join('\n'),
    };
  }
  const nombre = CORREOS_EDITABLES[trabajo.correo as IdCorreo].nombre;
  if (trabajo.cambio === 'destinos') {
    return {
      asunto: `Cambió a quién llega el correo «${nombre}»`,
      texto: [
        `Un admin cambió en el panel los destinatarios del correo «${nombre}».`,
        '',
        'Antes:',
        ...renglonesDestinos(trabajo.antes),
        '',
        'Ahora:',
        ...renglonesDestinos(trabajo.despues),
        '',
        REVISE,
      ].join('\n'),
    };
  }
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
    ...redactarAvisoAjustes(trabajo.data),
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
  await boss.work<TrabajoAvisoAjustes>(
    COLA_AVISO_COPIA_COMERCIAL,
    { localConcurrency: 1 },
    async (trabajos) => {
      for (const trabajo of trabajos) {
        try {
          const r = await avisarCambioCopia(bd, enviador, trabajo.data);
          if (r.estado === 'ENVIADO') log(`[configuracion] aviso del cambio a ${r.admins} admins.`);
          if (r.estado === 'SIN_DESTINATARIOS')
            log('[configuracion] hubo un cambio y no hay admins activos.');
          if (r.estado === 'INVALIDO')
            log('[configuracion] aviso de un cambio con datos inválidos.');
        } catch (error) {
          log(`[configuracion] no se pudo enviar el aviso de un cambio: ${nombreError(error)}`);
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
