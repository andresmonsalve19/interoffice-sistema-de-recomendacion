import { randomInt } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import {
  clientePruebas,
  conApp,
  conBd,
  TOPE_E2E,
  type ContextoE2e,
} from '../../pruebas/app-bd.prueba.js';
import { IP_EVALUACION, LIMITES_CHAT } from '../chat/chat.service.js';
import { MAX_CONVERSACIONES_CLIENTE } from './historial.service.js';

type Bd = ContextoE2e['bd'];
type Resumen = { id: string; titulo: string; ultimoMensaje: string; preguntas: number };

const RUTA = '/api/cliente/conversaciones';
const NOTA = '\n\n**Precisión de Interoffice:** vale lo que dicen nuestras políticas.';

/**
 * Las conversaciones guardadas del cliente contra la BD (ADR-037): solo las suyas, de
 * cualquiera de sus sesiones; las suprimidas, las vacías y las ajenas no aparecen ni se abren;
 * abrir una la pasa a la sesión de ahora y devuelve los mensajes sin precios.
 */
describe.skipIf(!conBd)('Conversaciones guardadas del cliente', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  async function cliente(bd: Bd) {
    const lista = await bd.priceList.findFirstOrThrow({
      where: { esDefault: true },
      select: { id: true },
    });
    return bd.client.create({
      data: {
        tipo: 'PERSONA_NATURAL',
        tipoDoc: 'CC',
        documento: `6${String(randomInt(0, 1e9)).padStart(9, '0')}`,
        nombre: 'Cliente de prueba',
        email: 'cliente.prueba@ejemplo.co',
        priceListId: lista.id,
        origen: 'ADMIN',
        esPrueba: true,
      },
      select: { id: true, documento: true },
    });
  }

  /** Entra con el documento y devuelve la galleta y el id de la sesión nueva. */
  async function entrar(contexto: ContextoE2e, clienteId: string, documento: string) {
    const galleta = await contexto.entrarCliente(documento);
    const sesion = await contexto.bd.clientSession.findFirstOrThrow({
      where: { clientId: clienteId },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    return { galleta, sesionId: sesion.id };
  }

  /** Una conversación con sus mensajes, en orden, separados por un segundo. */
  async function conversacion(
    bd: Bd,
    sesionId: string,
    mensajes: { rol: 'USUARIO' | 'ASISTENTE'; contenido: string; toolCalls?: object }[],
    opciones: { inicio?: Date; suprimida?: boolean } = {},
  ) {
    const inicio = opciones.inicio ?? new Date(Date.now() - 60_000);
    const fila = await bd.conversation.create({
      data: {
        clientSessionId: sesionId,
        priceListNumero: 1,
        ...(opciones.suprimida ? { suprimidaAt: new Date() } : {}),
      },
      select: { id: true },
    });
    for (const [i, m] of mensajes.entries()) {
      await bd.message.create({
        data: {
          conversationId: fila.id,
          rol: m.rol,
          contenido: m.contenido,
          ...(m.toolCalls ? { toolCalls: m.toolCalls } : {}),
          createdAt: new Date(inicio.getTime() + i * 1000),
        },
      });
    }
    return fila.id;
  }

  const ID_A = '0190a000-0000-7000-8000-00000000000a';
  const ID_B = '0190a000-0000-7000-8000-00000000000b';
  const ID_C = '0190a000-0000-7000-8000-00000000000c';

  /** Lo que el SDK guarda de un turno: dos precios bien y uno con error. */
  const herramientas = {
    promptVersionId: null,
    mensajes: [
      {
        role: 'assistant',
        content: [
          {
            type: 'tool-call',
            toolCallId: 't1',
            toolName: 'precio_para_cliente',
            input: { ids: [ID_A, ID_B] },
          },
          {
            type: 'tool-call',
            toolCallId: 't2',
            toolName: 'buscar_productos',
            input: { consulta: ID_C },
          },
          {
            type: 'tool-call',
            toolCallId: 't3',
            toolName: 'precio_para_cliente',
            input: { ids: [ID_C] },
          },
          {
            type: 'tool-call',
            toolCallId: 't4',
            toolName: 'precio_para_cliente',
            input: { ids: [ID_A] },
          },
        ],
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 't1',
            toolName: 'precio_para_cliente',
            output: { type: 'json', value: {} },
          },
          {
            type: 'tool-result',
            toolCallId: 't3',
            toolName: 'precio_para_cliente',
            output: { type: 'error-text', value: 'x' },
          },
        ],
      },
    ],
  };

  it('lista solo las del cliente, de todas sus sesiones, la más reciente primero', async () => {
    await conApp(prisma, async (contexto) => {
      const { bd } = contexto;
      const yo = await cliente(bd);
      const otro = await cliente(bd);
      const antes = await entrar(contexto, yo.id, yo.documento);
      const ahora = await entrar(contexto, yo.id, yo.documento);
      const ajena = await entrar(contexto, otro.id, otro.documento);

      const vieja = await conversacion(
        bd,
        antes.sesionId,
        [
          { rol: 'USUARIO', contenido: '  Necesito   sillas\nergonómicas ' },
          { rol: 'ASISTENTE', contenido: 'Claro.' },
        ],
        { inicio: new Date(Date.now() - 3_600_000) },
      );
      const larga = 'Busco repuestos para una silla gerencial '.repeat(4);
      const nueva = await conversacion(bd, ahora.sesionId, [
        { rol: 'USUARIO', contenido: larga },
        { rol: 'ASISTENTE', contenido: 'Le muestro.' },
        { rol: 'USUARIO', contenido: 'Y el precio' },
      ]);
      // No aparecen: vacía, suprimida, ajena, terminada y del set dorado.
      await conversacion(bd, ahora.sesionId, []);
      await conversacion(bd, ahora.sesionId, [{ rol: 'USUARIO', contenido: 'Borrada' }], {
        suprimida: true,
      });
      await conversacion(bd, ajena.sesionId, [{ rol: 'USUARIO', contenido: 'De otro' }]);
      const cerrada = await conversacion(bd, ahora.sesionId, [
        { rol: 'USUARIO', contenido: 'Cerrada' },
      ]);
      await bd.conversation.update({ where: { id: cerrada }, data: { estado: 'CERRADA' } });
      const dorada = await conversacion(bd, ahora.sesionId, [
        { rol: 'USUARIO', contenido: 'Set dorado' },
      ]);
      const sesionDorada = await bd.clientSession.create({
        data: {
          clientId: yo.id,
          priceListId: (await bd.priceList.findFirstOrThrow({ where: { esDefault: true } })).id,
          ipHash: IP_EVALUACION,
          tokenHash: `dorado-${randomInt(0, 1e9)}`,
          expiresAt: new Date(Date.now() + 60_000),
        },
        select: { id: true },
      });
      await bd.conversation.update({
        where: { id: dorada },
        data: { clientSessionId: sesionDorada.id },
      });

      const respuesta = await contexto.web('GET', RUTA, undefined, { galleta: ahora.galleta });
      expect(respuesta.statusCode).toBe(200);
      const { conversaciones } = respuesta.json<{ conversaciones: Resumen[] }>();
      expect(conversaciones.map((c) => c.id)).toEqual([nueva, vieja]);
      expect(conversaciones[0]?.preguntas).toBe(2);
      expect(conversaciones[0]?.titulo.length).toBeLessThanOrEqual(80);
      expect(conversaciones[0]?.titulo.endsWith('…')).toBe(true);
      expect(conversaciones[1]?.titulo).toBe('Necesito sillas ergonómicas');
      expect(Date.parse(conversaciones[1]!.ultimoMensaje)).toBeGreaterThan(0);
      // Sin precios ni datos del cliente en la lista.
      expect(respuesta.body).not.toMatch(/precio"|documento|correo|email/i);

      const delOtro = await contexto.web('GET', RUTA, undefined, { galleta: ajena.galleta });
      expect(delOtro.json<{ conversaciones: Resumen[] }>().conversaciones).toHaveLength(1);
    });
  });

  it('muestra como mucho el tope, las más recientes', async () => {
    await conApp(prisma, async (contexto) => {
      const { bd } = contexto;
      const yo = await cliente(bd);
      const { galleta, sesionId } = await entrar(contexto, yo.id, yo.documento);
      const ids: string[] = [];
      for (let i = 0; i <= MAX_CONVERSACIONES_CLIENTE; i++) {
        ids.push(
          await conversacion(bd, sesionId, [{ rol: 'USUARIO', contenido: `Pregunta ${i}` }], {
            inicio: new Date(Date.now() - (100 - i) * 60_000),
          }),
        );
      }
      const respuesta = await contexto.web('GET', RUTA, undefined, { galleta });
      const { conversaciones } = respuesta.json<{ conversaciones: Resumen[] }>();
      expect(conversaciones).toHaveLength(MAX_CONVERSACIONES_CLIENTE);
      expect(conversaciones[0]?.id).toBe(ids.at(-1));
      expect(conversaciones.map((c) => c.id)).not.toContain(ids[0]);
    });
  });

  it('abrir una la pasa a la sesión de ahora y devuelve los mensajes sin precios', async () => {
    await conApp(prisma, async (contexto) => {
      const { bd } = contexto;
      const yo = await cliente(bd);
      const antes = await entrar(contexto, yo.id, yo.documento);
      const ahora = await entrar(contexto, yo.id, yo.documento);
      const id = await conversacion(bd, antes.sesionId, [
        { rol: 'USUARIO', contenido: 'Sillas para 5 puestos' },
        { rol: 'ASISTENTE', contenido: `Le recomiendo estas.${NOTA}`, toolCalls: herramientas },
        { rol: 'USUARIO', contenido: 'Gracias' },
        {
          rol: 'ASISTENTE',
          contenido: '',
          toolCalls: { interrumpido: true, motivo: 'detenido' },
        },
      ]);
      const respuestaAsesor = await bd.message.findFirstOrThrow({
        where: { conversationId: id, rol: 'ASISTENTE', contenido: { not: '' } },
        select: { id: true },
      });
      await bd.feedback.create({
        data: { messageId: respuestaAsesor.id, conversationId: id, valor: 'UP' },
      });

      const abierta = await contexto.web('POST', `${RUTA}/${id}/abrir`, undefined, {
        galleta: ahora.galleta,
      });
      expect(abierta.statusCode).toBe(200);
      const cuerpo = abierta.json<{
        id: string;
        llena: boolean;
        mensajes: Record<string, unknown>[];
      }>();
      expect(cuerpo.id).toBe(id);
      expect(cuerpo.llena).toBe(false);
      expect(cuerpo.mensajes.map((m) => m['rol'])).toEqual([
        'cliente',
        'asesor',
        'cliente',
        'asesor',
      ]);
      expect(cuerpo.mensajes[0]).toMatchObject({ texto: 'Sillas para 5 puestos' });
      expect(cuerpo.mensajes[1]).toMatchObject({
        texto: 'Le recomiendo estas.',
        nota: NOTA.trim(),
        interrumpida: false,
        ids: [ID_A, ID_B],
        voto: 'UP',
      });
      expect(cuerpo.mensajes[3]).toMatchObject({ interrumpida: true, ids: [], voto: null });
      // Lo que guarda el SDK no sale: ni las herramientas ni el prompt.
      expect(abierta.body).not.toMatch(/toolCalls|tool-call|promptVersionId|precio_para_cliente/);

      const fila = await bd.conversation.findUniqueOrThrow({
        where: { id },
        select: { clientSessionId: true },
      });
      expect(fila.clientSessionId).toBe(ahora.sesionId);
    });
  });

  it('no muestra ni abre las de sesiones sin la contraseña de hoy ni las del set dorado', async () => {
    await conApp(prisma, async (contexto) => {
      const { bd } = contexto;
      const yo = await cliente(bd);
      const ahora = await entrar(contexto, yo.id, yo.documento);
      const { contrasenaAt } = await bd.client.findUniqueOrThrow({
        where: { id: yo.id },
        select: { contrasenaAt: true },
      });
      const lista = await bd.priceList.findFirstOrThrow({ where: { esDefault: true } });
      /** Una sesión vieja del mismo cliente, sin galleta: solo para colgarle una conversación. */
      const sesionVieja = (datos: { otpVerificadoAt?: Date; ipHash?: string }) =>
        bd.clientSession.create({
          data: {
            clientId: yo.id,
            priceListId: lista.id,
            ipHash: datos.ipHash ?? 'ip-de-prueba',
            tokenHash: `vieja-${randomInt(0, 1e9)}`,
            expiresAt: new Date(Date.now() + 60_000),
            ...(datos.otpVerificadoAt ? { otpVerificadoAt: datos.otpVerificadoAt } : {}),
          },
          select: { id: true },
        });
      // Antes de la 0.12, la lista 1 entraba solo con el documento (sin `otpVerificadoAt`) y la
      // lista 2 con un código, antes de que existiera la contraseña de hoy (ADR-036).
      const sinVerificar = await sesionVieja({});
      const antesDeLaContrasena = await sesionVieja({
        otpVerificadoAt: new Date(contrasenaAt!.getTime() - 60_000),
      });
      const dorada = await sesionVieja({ otpVerificadoAt: new Date(), ipHash: IP_EVALUACION });
      const ocultas = [
        await conversacion(bd, sinVerificar.id, [{ rol: 'USUARIO', contenido: 'De otro' }]),
        await conversacion(bd, antesDeLaContrasena.id, [{ rol: 'USUARIO', contenido: 'Vieja' }]),
        await conversacion(bd, dorada.id, [{ rol: 'USUARIO', contenido: 'Set dorado' }]),
      ];
      const propia = await conversacion(bd, ahora.sesionId, [{ rol: 'USUARIO', contenido: 'Mía' }]);

      const respuesta = await contexto.web('GET', RUTA, undefined, { galleta: ahora.galleta });
      const { conversaciones } = respuesta.json<{ conversaciones: Resumen[] }>();
      expect(conversaciones.map((c) => c.id)).toEqual([propia]);

      for (const id of ocultas) {
        const r = await contexto.web('POST', `${RUTA}/${id}/abrir`, undefined, {
          galleta: ahora.galleta,
        });
        expect(r.statusCode).toBe(404);
        const fila = await bd.conversation.findUniqueOrThrow({
          where: { id },
          select: { clientSessionId: true },
        });
        expect(fila.clientSessionId).not.toBe(ahora.sesionId);
      }
    });
  });

  it('al abrirla, la conversación toma la lista de la sesión de ahora', async () => {
    await conApp(prisma, async (contexto) => {
      const { bd } = contexto;
      const yo = await cliente(bd);
      const antes = await entrar(contexto, yo.id, yo.documento);
      const ahora = await entrar(contexto, yo.id, yo.documento);
      const id = await conversacion(bd, antes.sesionId, [{ rol: 'USUARIO', contenido: 'Hola' }]);
      await bd.conversation.update({ where: { id }, data: { priceListNumero: 2 } });
      const r = await contexto.web('POST', `${RUTA}/${id}/abrir`, undefined, {
        galleta: ahora.galleta,
      });
      expect(r.statusCode).toBe(200);
      const fila = await bd.conversation.findUniqueOrThrow({
        where: { id },
        select: { priceListNumero: true },
      });
      expect(fila.priceListNumero).toBe(1);
    });
  });

  it('una ajena, suprimida, terminada o inexistente responde 404 y no se mueve', async () => {
    await conApp(prisma, async (contexto) => {
      const { bd } = contexto;
      const yo = await cliente(bd);
      const otro = await cliente(bd);
      const mia = await entrar(contexto, yo.id, yo.documento);
      const ajena = await entrar(contexto, otro.id, otro.documento);
      const deOtro = await conversacion(bd, ajena.sesionId, [
        { rol: 'USUARIO', contenido: 'Hola' },
      ]);
      const suprimida = await conversacion(bd, mia.sesionId, [{ rol: 'USUARIO', contenido: 'X' }], {
        suprimida: true,
      });
      const cerrada = await conversacion(bd, mia.sesionId, [{ rol: 'USUARIO', contenido: 'Y' }]);
      await bd.conversation.update({ where: { id: cerrada }, data: { estado: 'CERRADA' } });

      for (const id of [deOtro, suprimida, cerrada, '0190a000-0000-7000-8000-0000000000ff']) {
        const r = await contexto.web('POST', `${RUTA}/${id}/abrir`, undefined, {
          galleta: mia.galleta,
        });
        expect(r.statusCode).toBe(404);
        expect(r.body).not.toContain('Hola');
      }
      const fila = await bd.conversation.findUniqueOrThrow({
        where: { id: deOtro },
        select: { clientSessionId: true },
      });
      expect(fila.clientSessionId).toBe(ajena.sesionId);

      const malo = await contexto.web('POST', `${RUTA}/no-es-un-id/abrir`, undefined, {
        galleta: mia.galleta,
      });
      expect(malo.statusCode).toBe(400);
    });
  });

  it('las de más de 90 días no se muestran ni se abren, aunque sigan en la BD (B91)', async () => {
    await conApp(prisma, async (contexto) => {
      const { bd } = contexto;
      const yo = await cliente(bd);
      const mia = await entrar(contexto, yo.id, yo.documento);
      const dia = 24 * 60 * 60_000;
      const vieja = await conversacion(bd, mia.sesionId, [
        { rol: 'USUARIO', contenido: 'Una pregunta de hace mucho' },
      ]);
      const reciente = await conversacion(bd, mia.sesionId, [
        { rol: 'USUARIO', contenido: 'Una pregunta de hace 89 días' },
      ]);
      await bd.conversation.update({
        where: { id: vieja },
        data: { createdAt: new Date(Date.now() - 91 * dia) },
      });
      await bd.conversation.update({
        where: { id: reciente },
        data: { createdAt: new Date(Date.now() - 89 * dia) },
      });

      const lista = await contexto.web('GET', RUTA, undefined, { galleta: mia.galleta });
      const ids = lista.json<{ conversaciones: Resumen[] }>().conversaciones.map((c) => c.id);
      expect(ids).toContain(reciente);
      expect(ids).not.toContain(vieja);

      const abrir = await contexto.web('POST', `${RUTA}/${vieja}/abrir`, undefined, {
        galleta: mia.galleta,
      });
      expect(abrir.statusCode).toBe(404);
      expect(abrir.body).not.toContain('hace mucho');
    });
  });

  it('una conversación llena se abre para leerla y avisa que no se puede seguir', async () => {
    await conApp(prisma, async (contexto) => {
      const { bd } = contexto;
      const yo = await cliente(bd);
      const { galleta, sesionId } = await entrar(contexto, yo.id, yo.documento);
      const mensajes = Array.from({ length: LIMITES_CHAT.mensajesPorConversacion }, (_, i) => ({
        rol: 'USUARIO' as const,
        contenido: `Pregunta ${i}`,
      }));
      const id = await conversacion(bd, sesionId, mensajes, {
        inicio: new Date(Date.now() - 3_600_000),
      });
      const r = await contexto.web('POST', `${RUTA}/${id}/abrir`, undefined, { galleta });
      expect(r.statusCode).toBe(200);
      const cuerpo = r.json<{ llena: boolean; mensajes: unknown[] }>();
      expect(cuerpo.llena).toBe(true);
      expect(cuerpo.mensajes).toHaveLength(LIMITES_CHAT.mensajesPorConversacion);
    });
  });

  it('pide sesión y, al abrir, el origen de la web', async () => {
    await conApp(prisma, async (contexto) => {
      const sin = await contexto.web('GET', RUTA, undefined, { galleta: null });
      expect(sin.statusCode).toBe(401);
      const yo = await cliente(contexto.bd);
      const { galleta, sesionId } = await entrar(contexto, yo.id, yo.documento);
      const id = await conversacion(contexto.bd, sesionId, [{ rol: 'USUARIO', contenido: 'Hola' }]);
      const otroOrigen = await contexto.web('POST', `${RUTA}/${id}/abrir`, undefined, {
        galleta,
        cabeceras: { origin: 'https://otro.invalid' },
      });
      expect(otroOrigen.statusCode).toBe(403);
    });
  });
});
