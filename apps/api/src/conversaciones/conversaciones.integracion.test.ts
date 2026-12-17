import { afterAll, describe, expect, it } from 'vitest';
import { type ClientePrisma, Prisma } from '@interoffice/db';
import { TEXTO_SUPRIMIDO } from '../clientes/clientes.service.js';
import { clientePruebas, conApp, conBd, cuerpo, TOPE_E2E } from '../pruebas/app-bd.prueba.js';

/**
 * Conversaciones, cotizaciones y retroalimentación de punta a punta (tarea 4.6). Los datos van
 * en marzo de 2032 y con la lista 9301, para no mezclarse con otros de la BD.
 */
const LISTA = 9301;
const RANGO = 'desde=2032-03-01&hasta=2032-03-31';

interface Pagina<T> {
  filas: T[];
  total: number;
  pagina: number;
  porPagina: number;
}

interface FilaConversacion {
  id: string;
  estado: string;
  lista: number;
  cliente: { id: string; nombre: string } | null;
  mensajes: number;
  cotizaciones: number;
  positivas: number;
  negativas: number;
  costoUsd: number;
}

async function sembrar(bd: ClientePrisma) {
  const lista = await bd.priceList.findFirstOrThrow({ select: { id: true } });
  const cliente = await bd.client.create({
    data: {
      tipo: 'PERSONA_NATURAL',
      tipoDoc: 'CC',
      documento: '930100001',
      nombre: 'Cliente E2E Conversaciones',
      email: 'conversaciones-e2e@ejemplo.invalid',
      priceListId: lista.id,
      origen: 'ADMIN',
      esPrueba: true,
    },
    select: { id: true },
  });
  const sesion = await bd.clientSession.create({
    data: {
      clientId: cliente.id,
      priceListId: lista.id,
      tokenHash: 'e2e-conversaciones'.padEnd(64, '0'),
      expiresAt: new Date(Date.now() + 60_000),
      ipHash: 'x',
    },
    select: { id: true },
  });
  // 1 de marzo a las 11:30 p. m. de Colombia (ya 2 de marzo en UTC) y 31 de marzo.
  const conCliente = await bd.conversation.create({
    data: {
      clientSessionId: sesion.id,
      priceListNumero: LISTA,
      estado: 'CERRADA',
      createdAt: new Date('2032-03-02T04:30:00Z'),
    },
    select: { id: true },
  });
  const anonima = await bd.conversation.create({
    data: { priceListNumero: LISTA, createdAt: new Date('2032-03-31T20:00:00Z') },
    select: { id: true },
  });
  // Fuera del rango: 1 de abril a las 12:30 a. m. de Colombia.
  await bd.conversation.create({
    data: { priceListNumero: LISTA, createdAt: new Date('2032-04-01T05:30:00Z') },
  });
  const pregunta = await bd.message.create({
    data: {
      conversationId: conCliente.id,
      rol: 'USUARIO',
      contenido: 'Busco una silla ergonómica',
      createdAt: new Date('2032-03-02T04:30:01Z'),
    },
    select: { id: true },
  });
  const respuesta = await bd.message.create({
    data: {
      conversationId: conCliente.id,
      rol: 'ASISTENTE',
      contenido: 'Le recomiendo esta. '.repeat(30),
      toolCalls: [{ herramienta: 'buscar_productos', argumentos: { texto: 'silla' } }],
      tokensIn: 120,
      tokensOut: 80,
      createdAt: new Date('2032-03-02T04:30:05Z'),
    },
    select: { id: true },
  });
  await bd.feedback.createMany({
    data: [
      {
        conversationId: conCliente.id,
        messageId: respuesta.id,
        valor: 'DOWN',
        comentario: 'No era lo que buscaba',
        createdAt: new Date('2032-03-02T04:31:00Z'),
      },
      {
        conversationId: anonima.id,
        valor: 'UP',
        createdAt: new Date('2032-03-31T20:05:00Z'),
      },
    ],
  });
  await bd.usageEvent.createMany({
    data: [
      { agente: 'ASESOR', costo: 0.25 },
      { agente: 'ASESOR', costo: 0.125 },
      { agente: 'GUARDIAN', costo: 0.01 },
    ].map(({ agente, costo }) => ({
      agente: agente as 'ASESOR' | 'GUARDIAN',
      proveedor: 'OPENAI' as const,
      modelo: 'gpt-prueba',
      tokensIn: 100,
      tokensOut: 50,
      costoUsd: costo,
      conversationId: conCliente.id,
      createdAt: new Date('2032-03-02T04:30:05Z'),
    })),
  });
  await bd.recommendation.create({
    data: {
      conversationId: conCliente.id,
      motivo: 'Tiene soporte lumbar',
      aceptada: true,
      createdAt: new Date('2032-03-02T04:30:06Z'),
    },
  });
  const cotizacion = await bd.quote.create({
    data: {
      conversationId: conCliente.id,
      clientId: cliente.id,
      priceListNumero: LISTA,
      ivaPorcentaje: 19,
      subtotal: 200_000n,
      iva: 38_000n,
      total: 238_000n,
      pdfPath: '/datos/cotizaciones/interno.pdf',
      enviadaA: ['conversaciones-e2e@ejemplo.invalid'],
      createdAt: new Date('2032-03-02T04:40:00Z'),
      items: {
        create: [
          {
            codigo: 'E2E-1',
            referencia: 'Silla E2E',
            descripcion: 'Silla de prueba',
            cantidad: 2,
            precioUnit: 100_000,
          },
        ],
      },
    },
    select: { id: true, numero: true },
  });
  return {
    cliente: cliente.id,
    conCliente: conCliente.id,
    anonima: anonima.id,
    pregunta: pregunta.id,
    respuesta: respuesta.id,
    cotizacion,
  };
}

describe.skipIf(!conBd)(
  'Conversaciones, cotizaciones y retroalimentación',
  { timeout: TOPE_E2E },
  () => {
    const prisma = clientePruebas();
    afterAll(() => prisma.$disconnect());

    it('lista las conversaciones por día en la hora de Colombia, con sus conteos y su costo', async () => {
      await conApp(prisma, async ({ enviar, bd }) => {
        const s = await sembrar(bd);
        const r = await enviar('GET', `/admin-api/conversaciones?${RANGO}&lista=${LISTA}`);
        expect(r.statusCode).toBe(200);
        const pagina = cuerpo<Pagina<FilaConversacion>>(r);
        expect(pagina.total).toBe(2);
        // Del más reciente al más viejo.
        expect(pagina.filas.map((f) => f.id)).toEqual([s.anonima, s.conCliente]);
        expect(pagina.filas[1]).toMatchObject({
          estado: 'CERRADA',
          lista: LISTA,
          cliente: { id: s.cliente, nombre: 'Cliente E2E Conversaciones' },
          mensajes: 2,
          cotizaciones: 1,
          positivas: 0,
          negativas: 1,
          costoUsd: 0.385,
        });
        expect(pagina.filas[0]).toMatchObject({ cliente: null, mensajes: 0, positivas: 1 });

        const filtrar = async (consulta: string) =>
          cuerpo<Pagina<FilaConversacion>>(
            await enviar('GET', `/admin-api/conversaciones?lista=${LISTA}&${consulta}`),
          ).filas.map((f) => f.id);
        expect(await filtrar('desde=2032-03-02&hasta=2032-03-31')).toEqual([s.anonima]);
        expect(await filtrar('desde=2032-03-01&hasta=2032-03-01')).toEqual([s.conCliente]);
        expect(await filtrar(`${RANGO}&retro=DOWN`)).toEqual([s.conCliente]);
        expect(await filtrar(`${RANGO}&estado=ACTIVA`)).toEqual([s.anonima]);
        expect(await filtrar(`clienteId=${s.cliente}`)).toEqual([s.conCliente]);
        expect(await filtrar(`${RANGO}&porPagina=1&pagina=2`)).toEqual([s.conCliente]);
        // Los listados no traen el texto: no quedan en la auditoría.
        expect(await bd.auditLog.count({ where: { entidad: 'Conversation' } })).toBe(0);
      });
    });

    it('rechaza filtros desconocidos, fechas inválidas o al revés', async () => {
      await conApp(prisma, async ({ enviar }) => {
        for (const consulta of [
          'otro=1',
          'desde=2032-02-30',
          'desde=2032-03-10&hasta=2032-03-01',
          'estado=BORRADA',
          'lista=0',
          'porPagina=101',
          'pagina=10001',
        ]) {
          expect((await enviar('GET', `/admin-api/conversaciones?${consulta}`)).statusCode).toBe(
            400,
          );
        }
        for (const consulta of ['numero=0', 'conversacionId=x', 'clienteId=x', 'otro=1']) {
          expect((await enviar('GET', `/admin-api/cotizaciones?${consulta}`)).statusCode).toBe(400);
        }
        for (const consulta of ['valor=MEDIO', 'conComentario=quizas', 'otro=1']) {
          expect((await enviar('GET', `/admin-api/retroalimentacion?${consulta}`)).statusCode).toBe(
            400,
          );
        }
        const r = await enviar(
          'GET',
          '/admin-api/conversaciones?desde=2032-03-10&hasta=2032-03-01',
        );
        expect(cuerpo<{ detalles: { campo: string }[] }>(r).detalles[0]?.campo).toBe('hasta');
      });
    });

    it('el detalle trae mensajes, uso, cotizaciones y calificaciones, y queda en la auditoría', async () => {
      await conApp(prisma, async ({ enviar, bd, adminId }) => {
        const s = await sembrar(bd);
        const r = await enviar('GET', `/admin-api/conversaciones/${s.conCliente}`);
        expect(r.statusCode).toBe(200);
        const d = cuerpo<{
          mensajes: Record<string, unknown>[];
          mensajesOmitidos: number;
          cotizaciones: { numero: number; total: number }[];
          retroalimentacion: { valor: string; messageId: string | null }[];
          recomendaciones: { motivo: string; aceptada: boolean | null; producto: unknown }[];
          omitidos: Record<string, number>;
          uso: { costoUsd: number; llamadas: number; porAgente: { agente: string }[] };
          cliente: { id: string } | null;
        }>(r);
        expect(d.mensajes.map((m) => m['id'])).toEqual([s.pregunta, s.respuesta]);
        expect(d.mensajes[1]).not.toHaveProperty('toolCalls');
        expect(d.mensajesOmitidos).toBe(0);
        expect(d.recomendaciones).toEqual([
          expect.objectContaining({
            motivo: 'Tiene soporte lumbar',
            aceptada: true,
            producto: null,
          }),
        ]);
        expect(d.omitidos).toEqual({ recomendaciones: 0, cotizaciones: 0, retroalimentacion: 0 });
        expect(d.cotizaciones).toEqual([
          expect.objectContaining({ numero: s.cotizacion.numero, total: 238_000 }),
        ]);
        expect(d.retroalimentacion).toEqual([
          expect.objectContaining({ valor: 'DOWN', messageId: s.respuesta }),
        ]);
        expect(d.uso).toMatchObject({ costoUsd: 0.385, llamadas: 3 });
        expect(d.uso.porAgente.map((u) => u.agente)).toEqual(['ASESOR', 'GUARDIAN']);
        expect(d.cliente?.id).toBe(s.cliente);
        expect(d).toHaveProperty('evaluacion', null);

        const auditoria = await bd.auditLog.findMany({
          where: { entidad: 'Conversation', entidadId: s.conCliente },
          select: { accion: true, actorId: true, antes: true, despues: true },
        });
        expect(auditoria).toEqual([
          { accion: 'conversacion.consultada', actorId: adminId, antes: null, despues: null },
        ]);
      });
    });

    it('el detalle trae la rúbrica del evaluador, con los motivos solo si son texto', async () => {
      await conApp(prisma, async ({ enviar, bd }) => {
        const s = await sembrar(bd);
        await bd.conversationEval.create({
          data: {
            conversationId: s.conCliente,
            estado: 'CALIFICADA',
            entendimiento: 5,
            pertinencia: 4,
            completitud: 3,
            exactitud: 2,
            politicas: 5,
            claridad: 4,
            eficiencia: 1,
            puntaje: 68.57,
            motivos: { entendimiento: 'Preguntó el uso', exactitud: 7 },
            senales: { abandono: false },
            proveedor: 'OPENAI',
            modelo: 'modelo-evaluador',
            calificadaAt: new Date('2032-03-05T13:00:00Z'),
          },
        });
        const r = await enviar('GET', `/admin-api/conversaciones/${s.conCliente}`);
        expect(r.statusCode).toBe(200);
        const { evaluacion } = cuerpo<{
          evaluacion: {
            estado: string;
            modelo: string | null;
            criterios: {
              criterio: string;
              puntaje: number | null;
              motivo: string | null;
              critico: boolean;
            }[];
          };
        }>(r);
        expect(evaluacion).toMatchObject({
          estado: 'CALIFICADA',
          proveedor: 'OPENAI',
          modelo: 'modelo-evaluador',
          proximoIntentoAt: null,
          intentosMaximos: 3,
          suprimida: false,
          motivosSuprimidos: false,
        });
        expect(evaluacion).not.toHaveProperty('senales');
        expect(evaluacion.criterios.map((c) => c.criterio)).toEqual([
          'entendimiento',
          'pertinencia',
          'completitud',
          'exactitud',
          'politicas',
          'claridad',
          'eficiencia',
        ]);
        expect(evaluacion.criterios[0]).toEqual({
          criterio: 'entendimiento',
          puntaje: 5,
          motivo: 'Preguntó el uso',
          critico: false,
        });
        // Un motivo que no es texto no se devuelve; exactitud y políticas son críticos.
        expect(evaluacion.criterios[3]).toEqual({
          criterio: 'exactitud',
          puntaje: 2,
          motivo: null,
          critico: true,
        });
        expect(evaluacion.criterios[4]?.critico).toBe(true);

        // Tras suprimir, los motivos quedan en null, el detalle lo dice y sigue respondiendo.
        await bd.conversationEval.update({
          where: { conversationId: s.conCliente },
          data: { motivos: Prisma.DbNull },
        });
        await bd.conversation.update({
          where: { id: s.conCliente },
          data: { suprimidaAt: new Date('2032-03-06T09:00:00Z') },
        });
        const despues = await enviar('GET', `/admin-api/conversaciones/${s.conCliente}`);
        const sinMotivos = cuerpo<{
          evaluacion: {
            suprimida: boolean;
            motivosSuprimidos: boolean;
            criterios: { motivo: string | null }[];
          };
        }>(despues);
        expect(sinMotivos.evaluacion.suprimida).toBe(true);
        expect(sinMotivos.evaluacion.motivosSuprimidos).toBe(true);
        expect(sinMotivos.evaluacion.criterios.every((c) => c.motivo === null)).toBe(true);
        expect(cuerpo(despues)).not.toHaveProperty('suprimidaAt');
      });
    });

    it('con más de 500 mensajes devuelve los más recientes y dice cuántos omitió', async () => {
      await conApp(prisma, async ({ enviar, bd }) => {
        const { id } = await bd.conversation.create({
          data: { priceListNumero: LISTA, createdAt: new Date('2032-03-05T12:00:00Z') },
          select: { id: true },
        });
        const inicio = Date.parse('2032-03-05T12:00:00Z');
        await bd.message.createMany({
          data: Array.from({ length: 503 }, (_, i) => ({
            conversationId: id,
            rol: i % 2 ? ('ASISTENTE' as const) : ('USUARIO' as const),
            contenido: `Mensaje ${i}`,
            createdAt: new Date(inicio + i * 1000),
          })),
        });
        const d = cuerpo<{ mensajes: { contenido: string }[]; mensajesOmitidos: number }>(
          await enviar('GET', `/admin-api/conversaciones/${id}`),
        );
        expect(d.mensajesOmitidos).toBe(3);
        expect(d.mensajes).toHaveLength(500);
        expect(d.mensajes[0]?.contenido).toBe('Mensaje 3');
        expect(d.mensajes.at(-1)?.contenido).toBe('Mensaje 502');
      });
    });

    it('una conversación que no existe es 404 y no queda en la auditoría', async () => {
      await conApp(prisma, async ({ enviar, bd }) => {
        const id = '00000000-0000-7000-8000-000000000000';
        expect((await enviar('GET', `/admin-api/conversaciones/${id}`)).statusCode).toBe(404);
        expect((await enviar('GET', '/admin-api/conversaciones/no-es-un-id')).statusCode).toBe(400);
        expect(await bd.auditLog.count({ where: { entidadId: id } })).toBe(0);
      });
    });

    it('lista y muestra las cotizaciones sin la ruta del PDF y sin correos en el listado', async () => {
      await conApp(prisma, async ({ enviar, bd }) => {
        const s = await sembrar(bd);
        const lista = cuerpo<Pagina<Record<string, unknown>>>(
          await enviar('GET', `/admin-api/cotizaciones?${RANGO}&lista=${LISTA}`),
        );
        expect(lista.total).toBe(1);
        expect(lista.filas[0]).toMatchObject({
          id: s.cotizacion.id,
          numero: s.cotizacion.numero,
          cliente: { id: s.cliente },
          conversacionId: s.conCliente,
          subtotal: 200_000,
          iva: 38_000,
          total: 238_000,
          items: 1,
          unidades: 2,
          destinatarios: 1,
          envioEstado: 'PENDIENTE',
          enviadaAt: null,
        });
        expect(lista.filas[0]).not.toHaveProperty('enviadaA');
        const porNumero = cuerpo<Pagina<{ id: string }>>(
          await enviar('GET', `/admin-api/cotizaciones?numero=${s.cotizacion.numero}`),
        );
        expect(porNumero.filas.map((f) => f.id)).toEqual([s.cotizacion.id]);

        const detalle = cuerpo<Record<string, unknown>>(
          await enviar('GET', `/admin-api/cotizaciones/${s.cotizacion.id}`),
        );
        expect(detalle).toMatchObject({
          ivaPorcentaje: 19,
          envioEstado: 'PENDIENTE',
          enviadaAt: null,
          enviadaA: ['conversaciones-e2e@ejemplo.invalid'],
          items: [
            {
              codigo: 'E2E-1',
              cantidad: 2,
              precioUnit: 100_000,
              totalLinea: 200_000,
              productoId: null,
              paqueteId: null,
              motivoConfirmacion: null,
            },
          ],
        });
        expect(detalle).not.toHaveProperty('tienePdf');
        expect(JSON.stringify(detalle)).not.toContain('interno.pdf');
        // El detalle trae los correos: abrirlo queda en la auditoría; el listado no.
        expect(
          await bd.auditLog.findMany({
            where: { entidad: 'Quote', entidadId: s.cotizacion.id },
            select: { accion: true, entidadId: true, antes: true, despues: true },
          }),
        ).toEqual([
          {
            accion: 'cotizacion.consultada',
            entidadId: s.cotizacion.id,
            antes: null,
            despues: null,
          },
        ]);
        const deLaConversacion = cuerpo<Pagina<{ id: string }>>(
          await enviar('GET', `/admin-api/cotizaciones?conversacionId=${s.conCliente}`),
        );
        expect(deLaConversacion.filas.map((f) => f.id)).toEqual([s.cotizacion.id]);
        const delCliente = cuerpo<Pagina<{ id: string }>>(
          await enviar('GET', `/admin-api/cotizaciones?clienteId=${s.cliente}`),
        );
        expect(delCliente.filas.map((f) => f.id)).toEqual([s.cotizacion.id]);
        const id = '00000000-0000-7000-8000-000000000000';
        expect((await enviar('GET', `/admin-api/cotizaciones/${id}`)).statusCode).toBe(404);
      });
    });

    it('marca la venta de una cotización, la filtra y deja el cambio en la auditoría', async () => {
      await conApp(prisma, async ({ enviar, bd, adminId }) => {
        const s = await sembrar(bd);
        const url = `/admin-api/cotizaciones/${s.cotizacion.id}/venta`;
        const filtrar = async (venta: string) =>
          cuerpo<Pagina<{ id: string; venta: unknown }>>(
            await enviar('GET', `/admin-api/cotizaciones?${RANGO}&lista=${LISTA}&venta=${venta}`),
          ).filas;
        // Empieza sin marcar.
        expect(await filtrar('SIN_MARCAR')).toMatchObject([
          { id: s.cotizacion.id, venta: { estado: 'SIN_MARCAR', motivo: null } },
        ]);
        expect(await filtrar('GANADA')).toEqual([]);
        // Dejarla como está no cambia nada ni deja fila.
        expect((await enviar('PUT', url, { estado: 'SIN_MARCAR' })).statusCode).toBe(200);

        // Reglas del cuerpo: motivo solo con «perdida»; nota solo y siempre con «otro».
        for (const malo of [
          { estado: 'PERDIDA' },
          { estado: 'GANADA', motivo: 'PRECIO' },
          { estado: 'PERDIDA', motivo: 'OTRO' },
          { estado: 'PERDIDA', motivo: 'PRECIO', nota: 'sobra' },
          { estado: 'PERDIDA', motivo: 'OTRO', nota: 'x'.repeat(201) },
          { estado: 'PERDIDA', motivo: 'OTRO', nota: '   ' },
          // Caracteres de control e invisibles, como en los demás textos del panel.
          { estado: 'PERDIDA', motivo: 'OTRO', nota: 'a\u0000b' },
          { estado: 'PERDIDA', motivo: 'OTRO', nota: 'a\u202eb' },
          { estado: 'VENDIDA' },
          { estado: 'GANADA', extra: 1 },
        ]) {
          expect((await enviar('PUT', url, malo)).statusCode).toBe(400);
        }

        expect((await enviar('PUT', url, { estado: 'EN_SEGUIMIENTO' })).statusCode).toBe(200);
        expect((await filtrar('EN_SEGUIMIENTO')).map((f) => f.id)).toEqual([s.cotizacion.id]);
        const ganada = await enviar('PUT', url, { estado: 'GANADA' });
        expect(ganada.statusCode).toBe(200);
        expect(cuerpo(ganada)).toMatchObject({ estado: 'GANADA', motivo: null, nota: null });
        expect((await filtrar('GANADA')).map((f) => f.id)).toEqual([s.cotizacion.id]);
        // Marcar lo mismo otra vez no deja otra fila en la auditoría.
        expect((await enviar('PUT', url, { estado: 'GANADA' })).statusCode).toBe(200);

        const perdida = await enviar('PUT', url, {
          estado: 'PERDIDA',
          motivo: 'OTRO',
          nota: '  Cerró el local  ',
        });
        expect(cuerpo(perdida)).toMatchObject({
          estado: 'PERDIDA',
          motivo: 'OTRO',
          nota: 'Cerró el local',
        });
        const detalle = cuerpo<{ venta: Record<string, unknown> }>(
          await enviar('GET', `/admin-api/cotizaciones/${s.cotizacion.id}`),
        );
        expect(detalle.venta).toMatchObject({ estado: 'PERDIDA', motivo: 'OTRO' });
        expect(detalle.venta.marcadaPor).toEqual(expect.any(String));
        // Solo cambia el texto de la nota: la auditoría lo dice, sin ninguno de los dos textos.
        expect(
          (
            await enviar('PUT', url, {
              estado: 'PERDIDA',
              motivo: 'OTRO',
              nota: 'Compró usado',
            })
          ).statusCode,
        ).toBe(200);

        expect((await enviar('PUT', url, { estado: 'SIN_MARCAR' })).statusCode).toBe(200);
        expect(
          await bd.quote.findUniqueOrThrow({
            where: { id: s.cotizacion.id },
            select: { ventaEstado: true, ventaMotivo: true, ventaNota: true, ventaAt: true },
          }),
        ).toEqual({ ventaEstado: null, ventaMotivo: null, ventaNota: null, ventaAt: null });

        // La nota no queda en la auditoría: solo que cambió.
        const cambios = await bd.auditLog.findMany({
          where: { accion: 'cotizacion.venta_cambiada', entidadId: s.cotizacion.id },
          orderBy: { id: 'asc' },
          select: { actorId: true, entidadId: true, antes: true, despues: true },
        });
        const fila = (antes: object, despues: object) => ({
          actorId: adminId,
          entidadId: s.cotizacion.id,
          antes,
          despues,
        });
        const conTexto = 'con texto (no se guarda aquí)';
        expect(cambios).toEqual([
          fila({ estado: 'SIN_MARCAR' }, { estado: 'EN_SEGUIMIENTO' }),
          fila({ estado: 'EN_SEGUIMIENTO' }, { estado: 'GANADA' }),
          fila(
            { estado: 'GANADA', motivo: null, nota: null },
            { estado: 'PERDIDA', motivo: 'OTRO', nota: conTexto },
          ),
          fila({ nota: conTexto }, { nota: 'texto cambiado (no se guarda aquí)' }),
          fila(
            { estado: 'PERDIDA', motivo: 'OTRO', nota: conTexto },
            { estado: 'SIN_MARCAR', motivo: null, nota: null },
          ),
        ]);
        expect(JSON.stringify(cambios)).not.toContain('Cerró el local');
        expect(JSON.stringify(cambios)).not.toContain('Compró usado');

        // Una cotización sin cliente (suprimido o de antes de la contraseña) no recibe notas:
        // ninguna supresión futura las alcanzaría.
        const sinCliente = await bd.quote.create({
          data: {
            priceListNumero: LISTA,
            ivaPorcentaje: 19,
            subtotal: 100n,
            iva: 19n,
            total: 119n,
            enviadaA: [],
          },
          select: { id: true },
        });
        const urlSin = `/admin-api/cotizaciones/${sinCliente.id}/venta`;
        const sinNota = await enviar('PUT', urlSin, {
          estado: 'PERDIDA',
          motivo: 'OTRO',
          nota: 'Algo',
        });
        expect(sinNota.statusCode).toBe(409);
        expect(
          (await enviar('PUT', urlSin, { estado: 'PERDIDA', motivo: 'PRECIO' })).statusCode,
        ).toBe(200);

        const otra = '00000000-0000-7000-8000-000000000000';
        expect(
          (await enviar('PUT', `/admin-api/cotizaciones/${otra}/venta`, { estado: 'GANADA' }))
            .statusCode,
        ).toBe(404);
      });
    });

    it('lista la retroalimentación con un extracto del mensaje y el conteo por valor', async () => {
      await conApp(prisma, async ({ enviar, bd }) => {
        const s = await sembrar(bd);
        const r = cuerpo<
          Pagina<{
            valor: string;
            comentario: string | null;
            conversacionId: string;
            mensaje: { id: string; extracto: string } | null;
          }> & { resumen: { positivas: number; negativas: number } }
        >(await enviar('GET', `/admin-api/retroalimentacion?${RANGO}&valor=DOWN`));
        expect(r.total).toBe(1);
        expect(r.resumen).toEqual({ positivas: 1, negativas: 1 });
        expect(r.filas[0]).toMatchObject({
          valor: 'DOWN',
          comentario: 'No era lo que buscaba',
          conversacionId: s.conCliente,
          mensaje: { id: s.respuesta },
          cliente: { id: s.cliente, nombre: 'Cliente E2E Conversaciones', esPrueba: true },
        });
        expect(r.filas[0]?.mensaje?.extracto).toHaveLength(300);
        expect(r.filas[0]?.mensaje?.extracto.endsWith('…')).toBe(true);

        const sinComentario = cuerpo<Pagina<{ conversacionId: string; cliente: unknown }>>(
          await enviar('GET', `/admin-api/retroalimentacion?${RANGO}&conComentario=false`),
        );
        expect(sinComentario.filas.map((f) => f.conversacionId)).toEqual([s.anonima]);
        // La conversación sin sesión identificada no tiene cliente.
        expect(sinComentario.filas[0]?.cliente).toBeNull();
        const conComentario = cuerpo<Pagina<{ conversacionId: string }>>(
          await enviar('GET', `/admin-api/retroalimentacion?${RANGO}&conComentario=true`),
        );
        expect(conComentario.filas.map((f) => f.conversacionId)).toEqual([s.conCliente]);
      });
    });

    it('del mensaje calificado da el extracto solo si es del asesor, y cada página se audita', async () => {
      await conApp(prisma, async ({ enviar, bd, adminId }) => {
        const s = await sembrar(bd);
        await bd.feedback.create({
          data: {
            conversationId: s.conCliente,
            messageId: s.pregunta,
            valor: 'UP',
            createdAt: new Date('2032-03-02T04:32:00Z'),
          },
        });
        const r = cuerpo<
          Pagina<{ mensaje: { id: string; rol: string; extracto: string | null } | null }>
        >(await enviar('GET', `/admin-api/retroalimentacion?${RANGO}&valor=UP`));
        expect(r.filas.map((f) => f.mensaje)).toEqual([
          null,
          { id: s.pregunta, rol: 'USUARIO', extracto: null },
        ]);
        expect(
          await bd.auditLog.findMany({
            where: { entidad: 'Feedback' },
            select: { accion: true, actorId: true, entidadId: true, antes: true, despues: true },
          }),
        ).toEqual([
          {
            accion: 'retroalimentacion.consultada',
            actorId: adminId,
            entidadId: null,
            antes: null,
            despues: null,
          },
        ]);
      });
    });

    it('suprimir al cliente borra el texto de sus conversaciones y conserva las métricas', async () => {
      await conApp(prisma, async ({ enviar, bd, reautenticar }) => {
        const s = await sembrar(bd);
        expect(
          (
            await enviar('PUT', `/admin-api/cotizaciones/${s.cotizacion.id}/venta`, {
              estado: 'PERDIDA',
              motivo: 'OTRO',
              nota: 'Habló con la esposa del cliente',
            })
          ).statusCode,
        ).toBe(200);
        // Lo que buscó sin resultado y su carrito (ADR-043) se van con él.
        await bd.searchMiss.create({
          data: { conversationId: s.conCliente, texto: 'silla rosada' },
        });
        await bd.cartEvent.create({
          data: {
            conversationId: s.conCliente,
            clientId: s.cliente,
            tipo: 'AGREGAR',
            origen: 'CLIENTE',
            cantidadAntes: 0,
            cantidadDespues: 1,
          },
        });
        await reautenticar();
        expect((await enviar('DELETE', `/admin-api/clientes/${s.cliente}`)).statusCode).toBe(204);
        expect(await bd.searchMiss.count({ where: { conversationId: s.conCliente } })).toBe(0);
        expect(await bd.cartEvent.count({ where: { conversationId: s.conCliente } })).toBe(0);
        // La nota de la venta la escribió un admin y podría nombrar al cliente.
        expect(
          await bd.quote.findUniqueOrThrow({
            where: { id: s.cotizacion.id },
            select: { ventaEstado: true, ventaMotivo: true, ventaNota: true },
          }),
        ).toEqual({ ventaEstado: 'PERDIDA', ventaMotivo: 'OTRO', ventaNota: TEXTO_SUPRIMIDO });
        const conversacion = await bd.conversation.findUniqueOrThrow({
          where: { id: s.conCliente },
          select: {
            clientSessionId: true,
            resumen: true,
            mensajes: { select: { contenido: true, toolCalls: true } },
            recomendaciones: { select: { motivo: true } },
            feedback: { select: { comentario: true, valor: true } },
            _count: { select: { usos: true } },
          },
        });
        const suprimido = '[Suprimido a solicitud del titular]';
        expect(conversacion).toEqual({
          clientSessionId: null,
          resumen: null,
          mensajes: [
            { contenido: suprimido, toolCalls: null },
            { contenido: suprimido, toolCalls: null },
          ],
          recomendaciones: [{ motivo: suprimido }],
          feedback: [{ comentario: suprimido, valor: 'DOWN' }],
          _count: { usos: 3 },
        });
        // La conversación sin cliente no se toca.
        expect(
          await bd.auditLog.findMany({
            where: { accion: 'conversacion.anonimizada' },
            select: { entidadId: true, antes: true, despues: true },
          }),
        ).toEqual([{ entidadId: s.conCliente, antes: null, despues: null }]);
      });
    });

    it('las rutas piden la sesión del admin y rechazan otro sitio', async () => {
      await conApp(prisma, async ({ app, enviar, bd }) => {
        const s = await sembrar(bd);
        for (const url of [
          '/admin-api/conversaciones',
          `/admin-api/conversaciones/${s.conCliente}`,
          '/admin-api/cotizaciones',
          `/admin-api/cotizaciones/${s.cotizacion.id}`,
          '/admin-api/retroalimentacion',
        ]) {
          expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
          const otroSitio = await enviar('GET', url, undefined, { 'sec-fetch-site': 'cross-site' });
          expect(otroSitio.statusCode).toBe(403);
        }
        // El único cambio: sin sesión (ni origen, que la guardia revisa primero en un cambio),
        // desde otro sitio o sin el token CSRF, 403.
        const venta = `/admin-api/cotizaciones/${s.cotizacion.id}/venta`;
        const cuerpoVenta = { estado: 'GANADA' };
        expect(
          (await app.inject({ method: 'PUT', url: venta, payload: cuerpoVenta })).statusCode,
        ).toBe(403);
        expect(
          (await enviar('PUT', venta, cuerpoVenta, { 'sec-fetch-site': 'cross-site' })).statusCode,
        ).toBe(403);
        expect(
          (await enviar('PUT', venta, cuerpoVenta, { 'x-csrf-token': 'otro' })).statusCode,
        ).toBe(403);
        expect(
          await bd.quote.findUniqueOrThrow({
            where: { id: s.cotizacion.id },
            select: { ventaEstado: true },
          }),
        ).toEqual({ ventaEstado: null });
        // Nada de lo rechazado queda como lectura ni como cambio.
        expect(
          await bd.auditLog.count({
            where: { entidad: { in: ['Conversation', 'Quote', 'Feedback'] } },
          }),
        ).toBe(0);
      });
    });
  },
);
