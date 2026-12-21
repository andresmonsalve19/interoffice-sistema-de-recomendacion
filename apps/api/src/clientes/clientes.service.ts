import { Inject, Injectable } from '@nestjs/common';
import { type ClientePrisma, Prisma } from '@interoffice/db';
import { normalizarDocumento } from '@interoffice/shared';
import { desvincularSeguimiento } from '../datos-tablero/seguimiento.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { noEncontrado, traducirErrorBd } from '../comun/bd.js';
import { ErrorApi } from '../comun/error-api.js';
import { rango } from '../comun/paginacion.js';
import { PRISMA } from '../configuracion.js';
import { bloquearAgente } from '../ia/candado.js';
import {
  type ClienteEdicion,
  type ClienteNuevo,
  type FiltroClientes,
  problemasDeIdentidad,
} from './clientes.esquemas.js';

const NO_EXISTE = 'El cliente no existe.';
const DUPLICADO = 'Ya existe un cliente con ese tipo y número de documento.';

const CAMPOS = {
  id: true,
  tipo: true,
  tipoDoc: true,
  documento: true,
  dv: true,
  nombre: true,
  email: true,
  priceListId: true,
  origen: true,
  habeasDataAt: true,
  habeasDataVersion: true,
  seguimientoAt: true,
  seguimientoVersion: true,
  activo: true,
  esPrueba: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.ClientSelect;

type FilaCliente = Prisma.ClientGetPayload<{ select: typeof CAMPOS }>;

/** El cliente como lo ve el panel: `correo` y `listaId`, los nombres de la API. */
function presentar({ email, priceListId, ...cliente }: FilaCliente) {
  return { ...cliente, correo: email, listaId: priceListId };
}

async function exigirLista(tx: Pick<ClientePrisma, 'priceList'>, id: string | undefined) {
  if (id === undefined) return;
  const lista = await tx.priceList.findUnique({ where: { id }, select: { id: true } });
  if (!lista) {
    throw new ErrorApi(400, 'entrada_invalida', 'Revise los datos enviados.', [
      { campo: 'listaId', mensaje: 'La lista de precios no existe.' },
    ]);
  }
}

interface Aviso {
  campo: string;
  mensaje: string;
}

/**
 * Los mismos avisos de la importación (leer-clientes.ts), sin repetir el dato: el correo de
 * otro cliente (los códigos de la lista 2 llegarían al mismo buzón) y el mismo número con otro
 * tipo de documento (p. ej. una persona con CC y con NIT). No impiden guardar.
 */
async function avisosDe(
  tx: Pick<ClientePrisma, 'client'>,
  cliente: { id: string; tipoDoc: FilaCliente['tipoDoc']; documento: string; email: string },
): Promise<Aviso[]> {
  const avisos: Aviso[] = [];
  const otro = { id: { not: cliente.id } };
  if (
    await tx.client.findFirst({ where: { ...otro, email: cliente.email }, select: { id: true } })
  ) {
    avisos.push({ campo: 'correo', mensaje: 'Otro cliente tiene el mismo correo.' });
  }
  const mismoNumero = await tx.client.findFirst({
    where: { ...otro, documento: cliente.documento, tipoDoc: { not: cliente.tipoDoc } },
    select: { id: true },
  });
  if (mismoNumero) {
    avisos.push({
      campo: 'documento',
      mensaje: 'Otro cliente tiene el mismo número con otro tipo de documento.',
    });
  }
  return avisos;
}

/**
 * Clientes (tarea 3.4, RF-A3). Desactivar es `activo: false`: el cliente ya no puede entrar
 * (ADR-036). Suprimir (`DELETE`, con reautenticación) borra sus datos de verdad
 * (Ley 1581, context/12 B22). Cambiar la lista, el documento o el correo, o desactivarlo,
 * cierra sus sesiones abiertas: la lista vive en la sesión (docs/02) y no debe quedar la vieja.
 */
@Injectable()
export class ClientesService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
  ) {}

  async listar(filtro: FiltroClientes) {
    const { q } = filtro;
    const documento = q ? normalizarDocumento(q) : null;
    const where: Prisma.ClientWhereInput = {
      ...(filtro.listaId ? { priceListId: filtro.listaId } : {}),
      ...(filtro.tipo ? { tipo: filtro.tipo } : {}),
      ...(filtro.activo === undefined ? {} : { activo: filtro.activo }),
      ...(filtro.esPrueba === undefined ? {} : { esPrueba: filtro.esPrueba }),
      ...(q
        ? {
            OR: [
              { nombre: { contains: q, mode: 'insensitive' } },
              { email: { contains: q.toLowerCase() } },
              ...(documento ? [{ documento }] : []),
            ],
          }
        : {}),
    };
    const filas = await this.bd.client.findMany({
      where,
      orderBy: [{ nombre: 'asc' }, { id: 'asc' }],
      ...rango(filtro),
      select: { ...CAMPOS, priceList: { select: { numero: true, nombre: true } } },
    });
    const total = await this.bd.client.count({ where });
    return {
      filas: filas.map(({ priceList, ...fila }) => ({ ...presentar(fila), lista: priceList })),
      total,
      pagina: filtro.pagina,
      porPagina: filtro.porPagina,
    };
  }

  async detalle(id: string) {
    const cliente = await this.bd.client.findUnique({
      where: { id },
      select: {
        ...CAMPOS,
        priceList: { select: { numero: true, nombre: true } },
        _count: { select: { cotizaciones: true } },
      },
    });
    if (!cliente) throw noEncontrado(NO_EXISTE);
    const { priceList, _count, ...fila } = cliente;
    return { ...presentar(fila), lista: priceList, cotizaciones: _count.cotizaciones };
  }

  async crear(datos: ClienteNuevo, actor: Actor) {
    const { correo, listaId, ...resto } = datos;
    try {
      return await this.bd.$transaction(async (tx) => {
        await exigirLista(tx, listaId);
        const creado = await tx.client.create({
          data: { ...resto, email: correo, priceListId: listaId, origen: 'ADMIN' },
          select: CAMPOS,
        });
        await this.auditoria.registrarCambio(
          {
            ...actor,
            accion: 'cliente.creado',
            entidad: 'Client',
            entidadId: creado.id,
            antes: null,
            despues: creado,
          },
          tx,
        );
        return { ...presentar(creado), avisos: await avisosDe(tx, creado) };
      });
    } catch (error) {
      traducirErrorBd(error, { duplicado: DUPLICADO });
    }
  }

  async editar(id: string, datos: ClienteEdicion, actor: Actor) {
    try {
      return await this.bd.$transaction(async (tx) => {
        // Bloqueo de la fila: dos ediciones a la vez no se pisan ni calculan sobre un `antes` viejo.
        const bloqueado = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "Client" WHERE id = ${id}::uuid FOR UPDATE`;
        if (bloqueado.length === 0) throw noEncontrado(NO_EXISTE);
        const antes = await tx.client.findUniqueOrThrow({ where: { id }, select: CAMPOS });
        await exigirLista(tx, datos.listaId);
        const cambiaIdentidad =
          datos.tipo !== undefined ||
          datos.tipoDoc !== undefined ||
          datos.documento !== undefined ||
          datos.dv !== undefined;
        const resultado = {
          tipo: datos.tipo ?? antes.tipo,
          tipoDoc: datos.tipoDoc ?? antes.tipoDoc,
          documento: datos.documento ?? antes.documento,
          // Pasar de NIT a cédula sin decir nada del DV lo quita.
          dv:
            datos.dv !== undefined
              ? datos.dv
              : (datos.tipoDoc ?? antes.tipoDoc) === 'NIT'
                ? antes.dv
                : null,
        };
        const problemas = problemasDeIdentidad(resultado);
        if (problemas.length > 0) {
          throw new ErrorApi(400, 'entrada_invalida', 'Revise los datos enviados.', problemas);
        }
        const despues = await tx.client.update({
          where: { id },
          data: {
            // La identidad se escribe solo si llegó alguno de sus campos.
            ...(cambiaIdentidad ? resultado : {}),
            ...(datos.nombre === undefined ? {} : { nombre: datos.nombre }),
            ...(datos.correo === undefined ? {} : { email: datos.correo }),
            ...(datos.listaId === undefined ? {} : { priceListId: datos.listaId }),
            ...(datos.activo === undefined ? {} : { activo: datos.activo }),
          },
          select: CAMPOS,
        });
        const cierra =
          despues.priceListId !== antes.priceListId ||
          despues.tipoDoc !== antes.tipoDoc ||
          despues.documento !== antes.documento ||
          despues.email !== antes.email ||
          (antes.activo && !despues.activo);
        const sesionesCerradas = cierra ? await cerrarSesionesDe(tx, id) : 0;
        await this.auditoria.registrarCambio(
          {
            ...actor,
            accion: 'cliente.editado',
            entidad: 'Client',
            entidadId: id,
            // Que el correo cambió, sin el correo (auditoría de la 3.5).
            antes: { ...antes, correoCambiado: false },
            despues: { ...despues, correoCambiado: despues.email !== antes.email },
          },
          tx,
        );
        const avisos = await avisosDe(tx, despues);
        return { ...presentar(despues), sesionesCerradas, avisos };
      });
    } catch (error) {
      traducirErrorBd(error, { duplicado: DUPLICADO });
    }
  }

  /** Retira el seguimiento comercial (ADR-045). Si no lo tenía, no cambia nada ni audita. */
  async retirarSeguimiento(id: string, actor: Actor) {
    await this.bd.$transaction(async (tx) => {
      const filas = await tx.$queryRaw<{ seguimientoVersion: string | null }[]>`
        SELECT "seguimientoVersion" FROM "Client" WHERE id = ${id}::uuid FOR UPDATE`;
      const fila = filas[0];
      if (!fila) throw noEncontrado(NO_EXISTE);
      if (fila.seguimientoVersion === null) return;
      await tx.client.update({
        where: { id },
        data: { seguimientoAt: null, seguimientoVersion: null },
      });
      await desvincularSeguimiento(tx, id);
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'cliente.seguimiento_retirado',
          entidad: 'Client',
          entidadId: id,
          antes: { seguimientoVersion: fila.seguimientoVersion },
          despues: { seguimientoVersion: null },
        },
        tx,
      );
    });
    return this.detalle(id);
  }

  /**
   * Supresión (Ley 1581): borra al cliente con sus códigos y sesiones. Sus cotizaciones (las
   * suyas y las de sus sesiones sin código) quedan sin cliente y sin destinatarios: se vacían
   * todos, porque el correo pudo cambiar después de enviarlas (auditorías de la 3.4 y la 6.3). Sus conversaciones quedan sin sesión y sin texto: se
   * borra lo escrito (mensajes, resumen, motivos y comentarios) y quedan los conteos, el uso y
   * las calificaciones, para las métricas (`conversacion.anonimizada`, docs/03 §22). Sus
   * solicitudes de asesor se borran con él (en cascada, ADR-050). Los casos de la memoria sacados de ellas se borran (`caso.borrado`, 7.5).
   * La auditoría guarda solo campos sin datos personales (`@interoffice/db/auditoria`).
   */
  async suprimir(id: string, actor: Actor) {
    await this.bd.$transaction(async (tx) => {
      // Primero, como al crear un caso o aprobar una propuesta: borrar casos cambia la huella de
      // la memoria, y una aprobación la ve antes o después, no a mitad (docs/03 §37).
      await bloquearAgente(tx, 'ASESOR');
      const bloqueado = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Client" WHERE id = ${id}::uuid FOR UPDATE`;
      if (bloqueado.length === 0) throw noEncontrado(NO_EXISTE);
      const antes = await tx.client.findUniqueOrThrow({ where: { id }, select: CAMPOS });
      // Sus sesiones, también las que esperan su código, en fila: una calificación en curso
      // (que también las pone en fila) termina antes de borrar los comentarios, o después ve
      // la sesión cerrada y no guarda nada (docs/03 §31).
      await tx.$queryRaw`
        SELECT id FROM "ClientSession"
        WHERE "clientId" = ${id}::uuid
           OR id IN (SELECT "clientSessionId" FROM "OtpCode" WHERE "clientId" = ${id}::uuid)
        FOR UPDATE`;
      // Antes de borrar sus sesiones: después, sus conversaciones ya no se pueden ubicar.
      const conversaciones = await anonimizarConversacionesDe(tx, id);
      // Los casos de la memoria (7.5) sacados de ellas: el admin los escribió sin datos
      // personales, pero son lo que pidió el titular. Se borran, no se retiran.
      const casos = await borrarCasosDe(tx, conversaciones);
      // También las cotizaciones de sus sesiones sin código (sin `clientId`): llevan el correo
      // que se escribió. Antes de cerrar las sesiones, que después ya no se pueden ubicar. Y las
      // que se mandaron a su correo desde cualquier otra sesión (un visitante que lo escribió).
      await tx.$executeRaw`
        UPDATE "Quote" SET "enviadaA" = '{}', "otrosPara" = '{}', "cc" = '{}', "cco" = '{}',
          -- La nota de una venta perdida la escribe un admin y podría nombrar al cliente.
          "ventaNota" = CASE WHEN "ventaMotivo" = 'OTRO' THEN ${TEXTO_SUPRIMIDO} ELSE NULL END
        WHERE "clientId" = ${id}::uuid
           OR "sessionId" IN (SELECT id FROM "ClientSession" WHERE "clientId" = ${id}::uuid)
           OR "sessionId" IN (SELECT "clientSessionId" FROM "OtpCode" WHERE "clientId" = ${id}::uuid)
           OR ${antes.email.toLowerCase()} = ANY("enviadaA")`;
      // Las sesiones a la espera de su código no son del cliente: se cierran aparte.
      await cerrarSesionesDe(tx, id);
      await tx.client.delete({ where: { id } });
      await this.auditoria.registrarCambios(
        [
          {
            ...actor,
            accion: 'cliente.suprimido',
            entidad: 'Client',
            entidadId: id,
            antes,
            despues: null,
          },
          ...casos.map(({ id: casoId, ...caso }) => ({
            ...actor,
            accion: 'caso.borrado',
            entidad: 'SuccessCase' as const,
            entidadId: casoId,
            antes: caso,
            despues: null,
          })),
          ...conversaciones.map((conversacionId) => ({
            ...actor,
            accion: 'conversacion.anonimizada',
            entidad: 'Conversation' as const,
            entidadId: conversacionId,
            antes: null,
            despues: null,
          })),
        ],
        tx,
      );
    });
  }
}

/** Lo que queda en lugar de lo que escribió el cliente o la IA en sus conversaciones. */
export const TEXTO_SUPRIMIDO = '[Suprimido a solicitud del titular]';

/**
 * Borra los casos de la memoria sacados de esas conversaciones (ya bloqueadas: un caso que se
 * crea a la vez espera y ve la conversación suprimida, docs/03 §37). Devuelve lo auditable.
 */
async function borrarCasosDe(
  tx: Pick<ClientePrisma, 'successCase'>,
  conversaciones: readonly string[],
) {
  if (conversaciones.length === 0) return [];
  const casos = await tx.successCase.findMany({
    where: { conversationId: { in: [...conversaciones] } },
    select: { id: true, agente: true, estado: true, conversationId: true, modelo: true },
    orderBy: { id: 'asc' },
  });
  if (casos.length > 0) {
    await tx.successCase.deleteMany({ where: { id: { in: casos.map((c) => c.id) } } });
  }
  return casos;
}

/**
 * Borra el texto de las conversaciones del cliente (las de sus sesiones): puede traer su
 * nombre, documento, teléfono o dirección. Devuelve sus ids.
 */
async function anonimizarConversacionesDe(
  tx: Pick<
    ClientePrisma,
    | 'conversation'
    | 'message'
    | 'recommendation'
    | 'feedback'
    | 'conversationEval'
    | 'searchMiss'
    | '$queryRaw'
  >,
  clientId: string,
): Promise<string[]> {
  // Las de sus sesiones y las de las sesiones que pidieron un código para él (como al cerrarlas).
  const filas = await tx.conversation.findMany({
    where: { sesion: { OR: [{ clientId }, { otps: { some: { clientId } } }] } },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  const ids = filas.map((fila) => fila.id);
  if (ids.length === 0) return ids;
  // Bloqueadas antes de borrar: el evaluador (7.1) bloquea la conversación para guardar su
  // calificación y, si el texto cambió mientras calificaba, la descarta (docs/03 §33).
  await tx.$queryRaw`
    SELECT id FROM "Conversation" WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
  const deEllas = { conversationId: { in: ids } };
  await tx.message.updateMany({
    where: deEllas,
    data: { contenido: TEXTO_SUPRIMIDO, toolCalls: Prisma.DbNull },
  });
  await tx.recommendation.updateMany({ where: deEllas, data: { motivo: TEXTO_SUPRIMIDO } });
  // Lo que buscó sin resultado (ADR-043) es texto suyo, aunque vaya sin datos personales.
  await tx.searchMiss.deleteMany({ where: deEllas });
  await tx.feedback.updateMany({
    where: { ...deEllas, comentario: { not: null } },
    data: { comentario: TEXTO_SUPRIMIDO },
  });
  // Los motivos del evaluador pueden citar lo que escribió el cliente; los puntajes no. Sus
  // filas se bloquean en orden, como las conversaciones, para no cruzarse con una pasada.
  await tx.$queryRaw`
    SELECT id FROM "ConversationEval" WHERE "conversationId" = ANY(${ids}::uuid[])
    ORDER BY "conversationId" FOR UPDATE`;
  await tx.conversationEval.updateMany({ where: deEllas, data: { motivos: Prisma.DbNull } });
  // Marcada: el evaluador ya no la toma ni manda su texto (docs/03 §33).
  await tx.conversation.updateMany({
    where: { id: { in: ids } },
    data: { resumen: null, suprimidaAt: new Date() },
  });
  return ids;
}

/**
 * Cierra las sesiones del cliente y borra sus enlaces pendientes para cambiar la contraseña
 * (ADR-038): uno enviado al correo de antes ya no sirve. Desde la 0.12 toda sesión tiene cliente;
 * las que esperaban un código (de antes, aún sin cliente) y los códigos pendientes se cierran
 * igual mientras exista la tabla `OtpCode` (context/12 B89).
 */
async function cerrarSesionesDe(
  tx: Pick<ClientePrisma, 'clientSession' | 'otpCode' | 'clientPasswordReset'>,
  clientId: string,
): Promise<number> {
  const ahora = new Date();
  const { count } = await tx.clientSession.updateMany({
    where: { revokedAt: null, OR: [{ clientId }, { otps: { some: { clientId } } }] },
    data: { revokedAt: ahora },
  });
  await tx.otpCode.updateMany({ where: { clientId, usedAt: null }, data: { usedAt: ahora } });
  await tx.clientPasswordReset.deleteMany({ where: { clientId } });
  return count;
}
