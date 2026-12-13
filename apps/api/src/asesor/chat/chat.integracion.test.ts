import { randomInt } from 'node:crypto';
import {
  crearModeloGuionado,
  type AgenteIA,
  type FabricaDeModelos,
  type Guion,
} from '@interoffice/ai';
import { afterAll, describe, expect, it } from 'vitest';
import {
  clientePruebas,
  conApp,
  conBd,
  cuerpo,
  galletaCliente,
  productoEnBd,
  TOPE_E2E,
  type ContextoE2e,
} from '../../pruebas/app-bd.prueba.js';
import { MENSAJE_FALLA_CHAT, REGLAS_CHAT } from './chat.controller.js';
import { ChatService, LIMITES_CHAT } from './chat.service.js';

type Bd = ContextoE2e['bd'];
type Evento = { type: string; messageMetadata?: { conversacionId?: string }; [k: string]: unknown };

/**
 * El chat del cliente contra la BD (tarea 5.3): modelos con guion, sin red. Se revisa que la
 * lista salga de la sesión, que la conversación sea de la sesión, que se guarde cada turno con
 * sus herramientas y que lo que se guarda rearme el historial del turno siguiente.
 */
describe.skipIf(!conBd)('Chat del cliente', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  const RUTA = '/api/cliente/chat';
  const CLAVE = `sk-prueba-${'c'.repeat(30)}CH01`;

  /** El guion de cada agente, por la prueba en curso. */
  const guiones = new Map<string, Guion>();
  const fabrica: FabricaDeModelos = (_proveedor, modelo) =>
    crearModeloGuionado(
      (llamada) => (guiones.get(modelo) ?? (() => ({ texto: 'Sin guion.' })))(llamada),
      modelo,
    );
  const opciones = { ia: { fabrica, esperaBaseMs: 1 } };

  async function configurar(
    { bd, enviar, reautenticar }: ContextoE2e,
    agentes: AgenteIA[] = ['ASESOR', 'REPUESTOS', 'COTIZADOR'],
  ) {
    await reautenticar();
    const clave = await enviar('POST', '/admin-api/ia/claves', {
      proveedor: 'OPENAI',
      clave: CLAVE,
    });
    expect(clave.statusCode).toBe(201);
    for (const agente of agentes) {
      await bd.agentConfig.deleteMany({ where: { agente } });
      await bd.promptVersion.updateMany({
        where: { agente, estado: 'ACTIVA' },
        data: { estado: 'ARCHIVADA' },
      });
      const ultima = await bd.promptVersion.findFirst({
        where: { agente },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const prompt = await bd.promptVersion.create({
        data: {
          agente,
          version: (ultima?.version ?? 0) + 1,
          contenido: `Prompt de prueba de ${agente}`,
          estado: 'ACTIVA',
          autor: 'HUMANO',
        },
        select: { id: true },
      });
      await bd.agentConfig.create({
        data: {
          agente,
          proveedor: 'OPENAI',
          modelo: `modelo-${agente.toLowerCase()}`,
          maxTokens: 400,
          promptVersionId: prompt.id,
        },
      });
    }
  }

  async function listas(bd: Bd) {
    const [l1, l2] = await Promise.all([
      bd.priceList.findFirstOrThrow({ where: { esDefault: true }, select: { id: true } }),
      bd.priceList.findFirstOrThrow({ where: { requiereOtp: true }, select: { id: true } }),
    ]);
    return { l1: l1.id, l2: l2.id };
  }

  async function clienteEn(bd: Bd, lista: string) {
    return bd.client.create({
      data: {
        tipo: 'PERSONA_NATURAL',
        tipoDoc: 'CC',
        documento: `7${String(randomInt(0, 1e9)).padStart(9, '0')}`,
        nombre: 'Cliente de prueba',
        email: 'cliente.prueba@ejemplo.co',
        priceListId: lista,
        origen: 'ADMIN',
        esPrueba: true,
      },
      select: { id: true, documento: true },
    });
  }

  const identificar = (web: ContextoE2e['web'], documento: string) =>
    web('POST', '/api/cliente/identificar', {
      tipoDoc: 'CC',
      documento,
      turnstile: 'token-de-prueba',
    });

  async function sesionLista1(contexto: ContextoE2e) {
    const { l1 } = await listas(contexto.bd);
    const cliente = await clienteEn(contexto.bd, l1);
    const galleta = galletaCliente(await identificar(contexto.web, cliente.documento));
    if (!galleta) throw new Error('Sin cookie');
    return galleta;
  }

  async function sesionLista2(contexto: ContextoE2e) {
    const { l2 } = await listas(contexto.bd);
    const cliente = await clienteEn(contexto.bd, l2);
    const pendiente = galletaCliente(await identificar(contexto.web, cliente.documento));
    const codigo = contexto.correos.at(-1)?.codigo;
    if (!pendiente || !codigo) throw new Error('Sin código');
    const verificada = await contexto.web(
      'POST',
      '/api/cliente/codigo/verificar',
      { codigo },
      { galleta: pendiente },
    );
    const galleta = galletaCliente(verificada);
    if (!galleta) throw new Error('Sin cookie');
    return galleta;
  }

  /** Un producto con 1.000 en la lista 1 y 800 en la lista 2. */
  async function producto(bd: Bd) {
    const { l1, l2 } = await listas(bd);
    const referencia = `CHAT-${randomInt(0, 1e9)}`;
    const fila = await productoEnBd(bd, { codigo: null, referencia });
    await bd.priceListItem.createMany({
      data: [
        { priceListId: l1, productId: fila.id, precio: 1000 },
        { priceListId: l2, productId: fila.id, precio: 800 },
      ],
    });
    return { id: fila.id, referencia };
  }

  function eventos(body: string): Evento[] {
    return body
      .split('\n')
      .filter((l) => l.startsWith('data: {'))
      .map((l) => JSON.parse(l.slice(6)) as Evento);
  }

  /** Envía un mensaje y espera a que la respuesta quede guardada. */
  async function chatear(
    contexto: ContextoE2e,
    galleta: string,
    mensaje: string,
    conversacionId?: string,
  ) {
    const respuesta = await contexto.web(
      'POST',
      RUTA,
      { mensaje, ...(conversacionId ? { conversacionId } : {}) },
      { galleta },
    );
    await contexto.app.get(ChatService).enCurso();
    return respuesta;
  }

  it('responde en flujo, guarda el turno y la lista del precio sale de la sesión', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        await configurar(contexto);
        const silla = await producto(contexto.bd);
        guiones.set('modelo-asesor', ({ resultados }) =>
          resultados.length === 0
            ? { llamadas: [{ herramienta: 'precio_para_cliente', entrada: { ids: [silla.id] } }] }
            : { texto: `Le recomiendo la ${silla.referencia}.` },
        );

        for (const [galleta, lista] of [
          [await sesionLista1(contexto), 1],
          [await sesionLista2(contexto), 2],
        ] as const) {
          const respuesta = await chatear(contexto, galleta, 'Busco una silla');
          expect(respuesta.statusCode).toBe(200);
          expect(respuesta.headers['content-type']).toContain('text/event-stream');
          expect(respuesta.headers['cache-control']).toBe('no-store, no-transform');
          expect(respuesta.headers['x-content-type-options']).toBe('nosniff');
          const lista$ = eventos(respuesta.body);
          const conversacionId = lista$[0]?.messageMetadata?.conversacionId;
          expect(conversacionId).toBeDefined();
          expect(respuesta.body).toContain(`Le recomiendo la ${silla.referencia}.`);
          // El precio nunca va en el flujo: la web lo pide a /api/cliente/precios (ADR-017).
          expect(respuesta.body).not.toMatch(/precioSinIva"?:\s*\d/);
          expect(respuesta.body).not.toContain('1000');
          expect(respuesta.body).not.toContain('800');

          const conversacion = await contexto.bd.conversation.findUniqueOrThrow({
            where: { id: conversacionId! },
            include: { mensajes: { orderBy: { createdAt: 'asc' } } },
          });
          expect(conversacion.priceListNumero).toBe(lista);
          expect(conversacion.mensajes.map((m) => m.rol)).toEqual(['USUARIO', 'ASISTENTE']);
          const respuestaAsesor = conversacion.mensajes[1]!;
          expect(respuestaAsesor.contenido).toBe(`Le recomiendo la ${silla.referencia}.`);
          expect(respuestaAsesor.tokensIn).toBe(20);
          expect(respuestaAsesor.tokensOut).toBe(10);
          expect(respuestaAsesor.toolCalls).toMatchObject({
            promptVersionId: expect.any(String) as string,
            subagentes: [],
          });
          // Ni lo guardado trae el valor: el modelo nunca lo vio.
          expect(JSON.stringify(respuestaAsesor.toolCalls)).not.toMatch(/"precio[^"]*":\s*\d/);
        }
      },
      opciones,
    );
  });

  it('el turno siguiente rearma el historial con lo guardado', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        await configurar(contexto);
        const vistos: number[] = [];
        guiones.set('modelo-asesor', ({ opciones: o, resultados }) => {
          if (resultados.length === 0) vistos.push(o.prompt.length);
          return { texto: `Respuesta ${vistos.length}` };
        });
        const galleta = await sesionLista1(contexto);
        const primera = await chatear(contexto, galleta, 'Hola');
        const id = eventos(primera.body)[0]?.messageMetadata?.conversacionId;
        const segunda = await chatear(contexto, galleta, 'Otra cosa', id);
        expect(segunda.statusCode).toBe(200);
        expect(eventos(segunda.body)[0]?.messageMetadata?.conversacionId).toBe(id);
        // system + user; luego system + user + assistant + user.
        expect(vistos).toEqual([2, 4]);
      },
      opciones,
    );
  });

  it('delega en el cotizador, que llena el carrito de la sesión', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        await configurar(contexto);
        const silla = await producto(contexto.bd);
        guiones.set('modelo-asesor', ({ resultados }) =>
          resultados.length === 0
            ? {
                llamadas: [
                  {
                    herramienta: 'armar_cotizacion',
                    entrada: {
                      items: [{ productoId: silla.id, referencia: silla.referencia, cantidad: 3 }],
                    },
                  },
                ],
              }
            : { texto: 'Listo, quedó en su cotización.' },
        );
        guiones.set('modelo-cotizador', ({ resultados }) =>
          resultados.length === 0
            ? {
                llamadas: [
                  {
                    herramienta: 'agregar_a_cotizacion',
                    entrada: { productoId: silla.id, cantidad: 3 },
                  },
                ],
              }
            : { texto: `Agregué 3 de ${silla.referencia}.` },
        );
        const galleta = await sesionLista1(contexto);
        const respuesta = await chatear(contexto, galleta, 'Cotíceme 3');
        expect(respuesta.statusCode).toBe(200);
        const id = eventos(respuesta.body)[0]?.messageMetadata?.conversacionId;
        const guardado = await contexto.bd.message.findFirstOrThrow({
          where: { conversationId: id!, rol: 'ASISTENTE' },
        });
        expect(guardado.toolCalls).toMatchObject({
          subagentes: [{ agente: 'COTIZADOR', error: null }],
        });
        // Asesor (2 llamadas) más cotizador (2 llamadas).
        expect(guardado.tokensIn).toBe(40);
        const carrito = await contexto.bd.cartItem.findMany({
          where: { productId: silla.id },
          select: { cantidad: true },
        });
        expect(carrito).toEqual([{ cantidad: 3 }]);
      },
      opciones,
    );
  });

  it('no deja usar la conversación de otra sesión, ni una inexistente', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        await configurar(contexto);
        guiones.set('modelo-asesor', () => ({ texto: 'Hola' }));
        const una = await sesionLista1(contexto);
        const otra = await sesionLista1(contexto);
        const primera = await chatear(contexto, una, 'Hola');
        const id = eventos(primera.body)[0]?.messageMetadata?.conversacionId;

        const ajena = await chatear(contexto, otra, 'Hola', id);
        expect(ajena.statusCode).toBe(404);
        const inexistente = await chatear(
          contexto,
          una,
          'Hola',
          '00000000-0000-7000-8000-000000000000',
        );
        expect(inexistente.statusCode).toBe(404);
        expect(await contexto.bd.message.count({ where: { conversationId: id! } })).toBe(2);
      },
      opciones,
    );
  });

  it('pide sesión, valida el cuerpo y no acepta la lista en el cuerpo', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        await configurar(contexto);
        const antes = await contexto.bd.conversation.count();
        const sinSesion = await contexto.web('POST', RUTA, { mensaje: 'Hola' });
        expect(sinSesion.statusCode).toBe(401);
        const galleta = await sesionLista1(contexto);
        for (const cuerpoMalo of [
          { mensaje: '' },
          { mensaje: '   ' },
          { mensaje: 'x'.repeat(LIMITES_CHAT.largoMensaje + 1) },
          { mensaje: 'Hola', priceListId: '00000000-0000-7000-8000-000000000000' },
          { mensaje: 'Hola', conversacionId: 'no-es-uuid' },
        ]) {
          const respuesta = await contexto.web('POST', RUTA, cuerpoMalo, { galleta });
          expect(respuesta.statusCode).toBe(400);
        }
        expect(await contexto.bd.conversation.count()).toBe(antes);
      },
      opciones,
    );
  });

  it('sin el asesor configurado responde 503 y no deja la conversación vacía', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        await contexto.bd.agentConfig.deleteMany({ where: { agente: 'ASESOR' } });
        const antes = await contexto.bd.conversation.count();
        const galleta = await sesionLista1(contexto);
        const respuesta = await chatear(contexto, galleta, 'Hola');
        expect(respuesta.statusCode).toBe(503);
        expect(cuerpo(respuesta)).toMatchObject({ error: 'no_disponible' });
        expect(await contexto.bd.conversation.count()).toBe(antes);
      },
      opciones,
    );
  });

  it('si el modelo falla a mitad, el cliente ve el aviso y queda un turno interrumpido', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        await configurar(contexto);
        guiones.set('modelo-asesor', () => Promise.reject(new Error('caído')));
        const galleta = await sesionLista1(contexto);
        const respuesta = await chatear(contexto, galleta, 'Hola');
        expect(respuesta.statusCode).toBe(200);
        expect(respuesta.body).toContain(JSON.stringify(MENSAJE_FALLA_CHAT).slice(1, -1));
        expect(respuesta.body).not.toContain('caído');
        const id = eventos(respuesta.body)[0]?.messageMetadata?.conversacionId;
        const guardado = await contexto.bd.message.findFirstOrThrow({
          where: { conversationId: id!, rol: 'ASISTENTE' },
        });
        expect(guardado.contenido).toBe('');
        expect(guardado.toolCalls).toMatchObject({ interrumpido: true });
      },
      opciones,
    );
  });

  it('limita los mensajes por sesión', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        await configurar(contexto);
        guiones.set('modelo-asesor', () => ({ texto: 'Hola' }));
        const galleta = await sesionLista1(contexto);
        let ultimo = 0;
        for (let i = 0; i <= REGLAS_CHAT.sesion.max; i++) {
          ultimo = (await chatear(contexto, galleta, `Hola ${i}`)).statusCode;
        }
        expect(ultimo).toBe(429);
      },
      opciones,
    );
  });
});
