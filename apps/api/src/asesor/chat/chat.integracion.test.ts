import { randomInt } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import {
  crearModeloGuionado,
  type AgenteIA,
  type FabricaDeModelos,
  type Guion,
} from '@interoffice/ai';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  clientePruebas,
  conApp,
  conBd,
  cuerpo,
  productoEnBd,
  TOPE_E2E,
  type ContextoE2e,
} from '../../pruebas/app-bd.prueba.js';
import { GALLETA_CLIENTE } from '../../auth-admin/galleta.js';
import { ENTORNO_PRUEBA } from '../../entorno.prueba.js';
import { MENSAJE_FALLA_CHAT, REGLAS_CHAT } from './chat.controller.js';
import { REGLAS_RETROALIMENTACION } from '../retroalimentacion/retroalimentacion.controller.js';
import { RetroalimentacionService } from '../retroalimentacion/retroalimentacion.service.js';
import { PresupuestoService } from '../../ia/presupuesto.service.js';
import {
  ChatService,
  LIMITES_CHAT,
  MENSAJE_ASESOR_NO_DISPONIBLE,
  MENSAJE_CUPO_DIARIO,
} from './chat.service.js';

type Bd = ContextoE2e['bd'];
type Evento = {
  type: string;
  messageMetadata?: { conversacionId?: string; mensajeId?: string };
  [k: string]: unknown;
};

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

  async function sesionLista1(contexto: ContextoE2e) {
    const { l1 } = await listas(contexto.bd);
    const cliente = await clienteEn(contexto.bd, l1);
    return contexto.entrarCliente(cliente.documento);
  }

  async function sesionLista2(contexto: ContextoE2e) {
    const { l2 } = await listas(contexto.bd);
    const cliente = await clienteEn(contexto.bd, l2);
    return contexto.entrarCliente(cliente.documento);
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
          // La tarjeta que mostró queda como recomendación de la conversación (ADR-043).
          expect(
            await contexto.bd.recommendation.findMany({
              where: { conversationId: conversacionId! },
              select: { productId: true, motivo: true },
            }),
          ).toEqual([{ productId: silla.id, motivo: 'tarjeta' }]);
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

  it('al modelo no le llegan correos ni teléfonos, y el guardián revisa lo que responde', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        await configurar(contexto);
        const codigo = `001-0102-${String(randomInt(0, 1e6)).padStart(6, '0')}`;
        await productoEnBd(contexto.bd, { codigo, referencia: `GUARD-${randomInt(0, 1e9)}` });
        const prompts: string[] = [];
        guiones.set('modelo-asesor', ({ opciones: o }) => {
          prompts.push(JSON.stringify(o.prompt));
          return { texto: 'Esa silla vale $185.000 más IVA y se la despachamos en 2 días.' };
        });
        const galleta = await sesionLista1(contexto);
        const mensaje = `Soy ana.prueba@ejemplo.co, cel 300 123 4567.\nQuiero el ${codigo}.`;
        const respuesta = await chatear(contexto, galleta, mensaje);
        expect(respuesta.statusCode).toBe(200);

        expect(prompts[0]).not.toContain('ana.prueba@ejemplo.co');
        expect(prompts[0]).not.toContain('300 123 4567');
        expect(prompts[0]).toContain('[correo]');
        expect(prompts[0]).toContain(codigo);

        expect(respuesta.body).not.toContain('185.000');
        expect(respuesta.body).toContain('[precio en la tarjeta]');
        expect(respuesta.body).toContain('Precisión de Interoffice');

        const id = eventos(respuesta.body)[0]?.messageMetadata?.conversacionId;
        const guardados = await contexto.bd.message.findMany({
          where: { conversationId: id! },
          orderBy: { createdAt: 'asc' },
        });
        // Lo del cliente queda tal cual; lo del asesor, revisado y con lo que encontró el guardián.
        expect(guardados[0]!.contenido).toBe(mensaje);
        expect(guardados[1]!.contenido).not.toContain('185.000');
        expect(guardados[1]!.contenido).toContain('Sujeto a programación de despacho.');
        const guardian = (guardados[1]!.toolCalls as { guardian: string[] }).guardian;
        expect([...guardian].sort()).toEqual(['PLAZO', 'PRECIO']);

        // El historial del turno siguiente tampoco lleva los datos ni el precio.
        await chatear(contexto, galleta, 'Gracias', id);
        expect(prompts[1]).not.toContain('ana.prueba@ejemplo.co');
        expect(prompts[1]).not.toContain('185.000');
        expect(prompts[1]).toContain(codigo);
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

  it('con la IA detenida por el tope responde 503 con el contacto y no llama al modelo', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        await configurar(contexto);
        const { bd } = contexto;
        await bd.usageEvent.deleteMany();
        await bd.usageEvent.create({
          data: {
            agente: 'ASESOR',
            proveedor: 'OPENAI',
            modelo: 'gpt-prueba-chat',
            tokensIn: 1,
            tokensOut: 1,
            costoUsd: 3,
          },
        });
        await bd.budgetConfig.deleteMany();
        await bd.budgetConfig.create({
          data: { id: 1, topeMensualUsd: 3, alertasPct: [100], accionAlTope: 'BLOQUEAR' },
        });
        const antes = await bd.conversation.count();
        const galleta = await sesionLista1(contexto);
        const respuesta = await chatear(contexto, galleta, 'Hola');
        expect(respuesta.statusCode).toBe(503);
        expect(cuerpo(respuesta)).toEqual({
          error: 'asesor_no_disponible',
          mensaje: MENSAJE_ASESOR_NO_DISPONIBLE,
        });
        expect(MENSAJE_ASESOR_NO_DISPONIBLE).toContain('comercial@interoffice.com.co');
        expect(await bd.conversation.count()).toBe(antes);
        expect(await bd.usageEvent.count()).toBe(1);
      },
      { ia: { ...opciones.ia, presupuesto: { vigenciaMs: 0 } } },
    );
  });

  it('con DEGRADAR, al tope el asesor responde con el modelo económico', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        await configurar(contexto);
        const { bd } = contexto;
        await bd.usageEvent.deleteMany();
        await bd.usageEvent.create({
          data: {
            agente: 'ASESOR',
            proveedor: 'OPENAI',
            modelo: 'gpt-prueba-chat',
            tokensIn: 1,
            tokensOut: 1,
            costoUsd: 3,
          },
        });
        await bd.budgetConfig.deleteMany();
        await bd.budgetConfig.create({
          data: {
            id: 1,
            topeMensualUsd: 3,
            alertasPct: [100],
            accionAlTope: 'DEGRADAR',
            proveedorEconomico: 'OPENAI',
            modeloEconomico: 'modelo-economico',
          },
        });
        guiones.set('modelo-asesor', () => ({ texto: 'Del modelo normal.' }));
        guiones.set('modelo-economico', () => ({ texto: 'Del modelo económico.' }));
        const galleta = await sesionLista1(contexto);
        const respuesta = await chatear(contexto, galleta, 'Hola');
        expect(respuesta.statusCode).toBe(200);
        expect(respuesta.body).toContain('Del modelo económico.');
        expect(respuesta.body).not.toContain('Del modelo normal.');
        const usos = await bd.usageEvent.findMany({
          where: { conversationId: { not: null } },
          select: { modelo: true },
        });
        expect(usos).toEqual([{ modelo: 'modelo-economico' }]);
      },
      { ia: { ...opciones.ia, presupuesto: { vigenciaMs: 0 } } },
    );
  });

  it('si el tope llega a mitad del turno, el subagente queda no disponible', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        await configurar(contexto);
        const silla = await producto(contexto.bd);
        // El tope llega mientras el asesor responde: el cotizador ya no se puede preparar.
        let detenida = false;
        vi.spyOn(contexto.app.get(PresupuestoService), 'estado').mockImplementation(() =>
          Promise.resolve(
            detenida
              ? { alcanzado: true, accion: 'BLOQUEAR', motivo: 'TOPE' }
              : { alcanzado: false },
          ),
        );
        guiones.set('modelo-asesor', ({ resultados }) => {
          if (resultados.length > 0) return { texto: 'Por ahora no puedo cotizar.' };
          detenida = true;
          return {
            llamadas: [
              {
                herramienta: 'armar_cotizacion',
                entrada: {
                  items: [{ productoId: silla.id, referencia: silla.referencia, cantidad: 1 }],
                },
              },
            ],
          };
        });
        guiones.set('modelo-cotizador', () => ({ texto: 'No debió llamarse.' }));
        const galleta = await sesionLista1(contexto);
        const respuesta = await chatear(contexto, galleta, 'Cotíceme 1');
        expect(respuesta.statusCode).toBe(200);
        const id = eventos(respuesta.body)[0]?.messageMetadata?.conversacionId;
        const guardado = await contexto.bd.message.findFirstOrThrow({
          where: { conversationId: id!, rol: 'ASISTENTE' },
        });
        expect(guardado.contenido).toBe('Por ahora no puedo cotizar.');
        expect(guardado.toolCalls).toMatchObject({
          subagentes: [{ agente: 'COTIZADOR', error: 'PRESUPUESTO' }],
        });
        expect(respuesta.body).not.toContain('No debió llamarse.');
      },
      opciones,
    );
  });

  it('el cupo diario de tokens es por cliente y, más alto, por conexión', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        await configurar(contexto);
        const { bd } = contexto;
        guiones.set('modelo-asesor', () => ({ texto: 'Hola.' }));
        const gastar = async (
          conversationId: string,
          tokensIn: number = LIMITES_CHAT.tokensPorDia,
        ) =>
          bd.usageEvent.create({
            data: {
              agente: 'ASESOR',
              proveedor: 'OPENAI',
              modelo: 'modelo-asesor',
              tokensIn,
              tokensOut: 0,
              costoUsd: 0,
              conversationId,
            },
          });
        const conversacionDe = (r: { body: string }) =>
          eventos(r.body)[0]?.messageMetadata?.conversacionId ?? '';

        // Lo gastado en una sesión cuenta en las otras del mismo cliente.
        const { l1 } = await listas(bd);
        const cliente = await clienteEn(bd, l1);
        const primera = await chatear(
          contexto,
          await contexto.entrarCliente(cliente.documento),
          'Hola',
        );
        expect(primera.statusCode).toBe(200);
        await gastar(conversacionDe(primera));
        const otra = await chatear(
          contexto,
          await contexto.entrarCliente(cliente.documento),
          'Hola',
        );
        expect(otra.statusCode).toBe(429);
        expect(cuerpo(otra)).toEqual({ error: 'cupo_diario', mensaje: MENSAJE_CUPO_DIARIO });

        // Otro cliente, desde la misma conexión, no se queda sin cupo por el primero.
        const ajeno = await chatear(contexto, await sesionLista2(contexto), 'Hola');
        expect(ajeno.statusCode).toBe(200);

        // Pero registrar más documentos no multiplica el cupo de la conexión.
        await gastar(
          conversacionDe(ajeno),
          LIMITES_CHAT.tokensPorDiaConexion - LIMITES_CHAT.tokensPorDia,
        );
        const tercero = await chatear(contexto, await sesionLista1(contexto), 'Hola');
        expect(tercero.statusCode).toBe(429);
        expect(cuerpo(tercero)).toEqual({ error: 'cupo_diario', mensaje: MENSAJE_CUPO_DIARIO });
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
        // Un turno cortado no deja recomendaciones: el cliente no vio la tarjeta.
        expect(await contexto.bd.recommendation.count({ where: { conversationId: id! } })).toBe(0);
      },
      opciones,
    );
  });

  /** Una promesa que la prueba cumple cuando quiere, y otra que avisa que el modelo ya habló. */
  function pausa() {
    let soltar!: () => void;
    let avisar!: () => void;
    const suelta = new Promise<void>((r) => (soltar = r));
    const llamado = new Promise<void>((r) => (avisar = r));
    return { soltar, llamado, avisar, suelta };
  }

  it('si el modelo falla después de una herramienta, queda un turno interrumpido', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        await configurar(contexto);
        const silla = await producto(contexto.bd);
        guiones.set('modelo-asesor', ({ resultados }) =>
          resultados.length === 0
            ? { llamadas: [{ herramienta: 'precio_para_cliente', entrada: { ids: [silla.id] } }] }
            : Promise.reject(new Error('caído en el paso 2')),
        );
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

  it('un turno a la vez por sesión: el segundo mensaje responde 409', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        await configurar(contexto);
        const { soltar, llamado, avisar, suelta } = pausa();
        guiones.set('modelo-asesor', async () => {
          avisar();
          await suelta;
          return { texto: 'Listo.' };
        });
        const galleta = await sesionLista1(contexto);
        const primero = contexto.web('POST', RUTA, { mensaje: 'Hola' }, { galleta });
        await llamado;
        const segundo = await contexto.web('POST', RUTA, { mensaje: 'Otra' }, { galleta });
        expect(segundo.statusCode).toBe(409);
        expect(cuerpo(segundo)).toMatchObject({ error: 'turno_en_curso' });
        soltar();
        expect((await primero).statusCode).toBe(200);
        await contexto.app.get(ChatService).enCurso();
        // Ya terminó: el siguiente pasa.
        expect((await chatear(contexto, galleta, 'Otra')).statusCode).toBe(200);
      },
      opciones,
    );
  });

  it('una conversación llena pide abrir otra', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        await configurar(contexto);
        guiones.set('modelo-asesor', () => ({ texto: 'Hola' }));
        const galleta = await sesionLista1(contexto);
        const primera = await chatear(contexto, galleta, 'Hola');
        const id = eventos(primera.body)[0]?.messageMetadata?.conversacionId;
        await contexto.bd.message.createMany({
          data: Array.from({ length: LIMITES_CHAT.mensajesPorConversacion - 1 }, (_, i) => ({
            conversationId: id!,
            rol: 'USUARIO' as const,
            contenido: `Mensaje ${i}`,
          })),
        });
        const llena = await chatear(contexto, galleta, 'Uno más', id);
        expect(llena.statusCode).toBe(409);
        expect(cuerpo(llena)).toMatchObject({ error: 'conversacion_llena' });
      },
      opciones,
    );
  });

  it('limita los mensajes por IP aunque cambie la sesión', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        await configurar(contexto);
        guiones.set('modelo-asesor', () => ({ texto: 'Hola' }));
        const ip = '203.0.113.77';
        // En serie: la transacción de la prueba no admite consultas en paralelo.
        const sesiones: string[] = [];
        while (sesiones.length * REGLAS_CHAT.sesion.max <= REGLAS_CHAT.ip.max) {
          sesiones.push(await sesionLista1(contexto));
        }
        const estados: number[] = [];
        for (let i = 0; i <= REGLAS_CHAT.ip.max; i++) {
          const galleta = sesiones[Math.floor(i / REGLAS_CHAT.sesion.max)]!;
          const r = await contexto.web('POST', RUTA, { mensaje: `Hola ${i}` }, { galleta, ip });
          await contexto.app.get(ChatService).enCurso();
          estados.push(r.statusCode);
        }
        expect(estados.slice(0, -1).every((e) => e === 200)).toBe(true);
        expect(estados.at(-1)).toBe(429);
      },
      opciones,
    );
  });

  /**
   * Con `inject` la petición nunca se destruye; sobre HTTP real, Node la destruye al leer el
   * cuerpo. El turno debe seguir hasta el final, y cortarse solo si el cliente cierra.
   */
  it('sobre HTTP real responde completo y se corta si el cliente cierra', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        await configurar(contexto);
        const galleta = await sesionLista1(contexto);
        await contexto.app.listen(0, '127.0.0.1');
        const { port } = contexto.app.getHttpServer().address() as AddressInfo;
        const enviar = (mensaje: string, senal?: AbortSignal) =>
          fetch(`http://127.0.0.1:${port}${RUTA}`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              origin: ENTORNO_PRUEBA.WEB_ORIGEN,
              cookie: `${GALLETA_CLIENTE}=${galleta}`,
            },
            body: JSON.stringify({ mensaje }),
            ...(senal ? { signal: senal } : {}),
          });

        guiones.set('modelo-asesor', () => ({ texto: 'Respuesta completa.' }));
        const completa = await enviar('Hola');
        expect(completa.status).toBe(200);
        expect(await completa.text()).toContain('Respuesta completa.');
        await contexto.app.get(ChatService).enCurso();
        const guardada = await contexto.bd.message.findFirstOrThrow({
          where: { rol: 'ASISTENTE', contenido: 'Respuesta completa.' },
        });
        expect(guardada.toolCalls).not.toMatchObject({ interrumpido: true });

        const { soltar, llamado, avisar, suelta } = pausa();
        guiones.set('modelo-asesor', async () => {
          avisar();
          await suelta;
          return { texto: 'Nadie lee esto.' };
        });
        const control = new AbortController();
        const cortada = enviar('Otra', control.signal).then((r) => r.text());
        await llamado;
        control.abort();
        await expect(cortada).rejects.toThrow();
        // Que el servidor vea el cierre antes de soltar al modelo.
        await new Promise((r) => setTimeout(r, 100));
        soltar();
        await contexto.app.get(ChatService).enCurso();
        expect(await contexto.bd.message.count({ where: { contenido: 'Nadie lee esto.' } })).toBe(
          0,
        );
        const ultima = await contexto.bd.message.findFirstOrThrow({
          where: { rol: 'ASISTENTE' },
          orderBy: { createdAt: 'desc' },
        });
        expect(ultima.toolCalls).toMatchObject({ interrumpido: true });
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

  it('el tope de calificaciones por conexión es mayor que el de una sesión', () => {
    expect(REGLAS_RETROALIMENTACION.ip.max).toBeGreaterThan(REGLAS_RETROALIMENTACION.sesion.max);
  });

  it('califica la respuesta del asesor: un voto por respuesta y solo la de su sesión', async () => {
    await conApp(
      prisma,
      async (contexto) => {
        await configurar(contexto);
        guiones.set('modelo-asesor', () => ({ texto: 'Le sirve la silla de malla.' }));
        const galleta = await sesionLista1(contexto);
        const respuesta = await contexto.web('POST', RUTA, { mensaje: 'Hola' }, { galleta });
        const inicio = eventos(respuesta.body)[0]?.messageMetadata;
        const conversacionId = inicio?.conversacionId;
        const mensajeId = inicio?.mensajeId;
        expect(mensajeId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/);
        const votar = (cuerpoVoto: Record<string, unknown>, g = galleta) =>
          contexto.web('POST', '/api/cliente/retroalimentacion', cuerpoVoto, { galleta: g });

        // Enseguida, sin esperar el guardado: la API lo espera en vez de dar 404.
        const primero = await votar({ conversacionId, mensajeId, valor: 'DOWN' });
        expect(primero.statusCode).toBe(204);
        await contexto.app.get(ChatService).enCurso();
        const guardada = await contexto.bd.message.findUniqueOrThrow({
          where: { id: mensajeId! },
          select: { rol: true, contenido: true },
        });
        expect(guardada).toEqual({ rol: 'ASISTENTE', contenido: 'Le sirve la silla de malla.' });

        // Votar otra vez cambia el voto y el comentario: sigue habiendo uno.
        const segundo = await votar({
          conversacionId,
          mensajeId,
          valor: 'DOWN',
          comentario: '  No tenía la silla que busco.  ',
        });
        expect(segundo.statusCode).toBe(204);
        expect(
          (await contexto.bd.feedback.findUniqueOrThrow({ where: { messageId: mensajeId! } }))
            .comentario,
        ).toBe('No tenía la silla que busco.');
        const tercero = await votar({ conversacionId, mensajeId, valor: 'UP' });
        expect(tercero.statusCode).toBe(204);
        const votos = await contexto.bd.feedback.findMany({ where: { messageId: mensajeId! } });
        expect(votos).toHaveLength(1);
        expect(votos[0]).toMatchObject({ conversationId: conversacionId, valor: 'UP' });
        expect(votos[0]?.comentario).toBeNull();
        await votar({ conversacionId, mensajeId, valor: 'DOWN', comentario: 'Faltó el precio.' });
        expect(
          await contexto.bd.feedback.findUniqueOrThrow({ where: { messageId: mensajeId! } }),
        ).toMatchObject({ valor: 'DOWN', comentario: 'Faltó el precio.' });

        // Lo que no se califica responde 404 igual: el mensaje del cliente, una respuesta
        // cortada (texto vacío), un id que no existe y la conversación de otra sesión.
        const delCliente = await contexto.bd.message.findFirstOrThrow({
          where: { conversationId: conversacionId!, rol: 'USUARIO' },
          select: { id: true },
        });
        const cortada = await contexto.bd.message.create({
          data: { conversationId: conversacionId!, rol: 'ASISTENTE', contenido: '' },
          select: { id: true },
        });
        const otra = await sesionLista1(contexto);
        for (const [id, g] of [
          [delCliente.id, galleta],
          [cortada.id, galleta],
          ['0190aaaa-0000-7000-8000-000000000000', galleta],
          [mensajeId!, otra],
        ] as const) {
          const rechazo = await votar({ conversacionId, mensajeId: id, valor: 'UP' }, g);
          expect(rechazo.statusCode).toBe(404);
          expect(cuerpo(rechazo)).toMatchObject({ error: 'no_encontrado' });
        }

        // El cuerpo es estricto: un valor, un campo de más, un comentario largo o con
        // caracteres invisibles dan 400.
        for (const malo of [
          { conversacionId, mensajeId, valor: 'MEH' },
          { conversacionId, mensajeId, valor: 'UP', clienteId: conversacionId },
          { conversacionId, mensajeId, valor: 'UP', comentario: 'x'.repeat(501) },
          { conversacionId, mensajeId, valor: 'UP', comentario: 'hola​mundo' },
          { conversacionId, mensajeId, valor: 'UP', comentario: '' },
          { conversacionId, mensajeId, valor: 'UP', comentario: 'Muy buena.' },
        ]) {
          expect((await votar(malo)).statusCode).toBe(400);
        }
        expect(
          await contexto.bd.feedback.count({ where: { conversationId: conversacionId! } }),
        ).toBe(1);

        // El comentario se guarda sin correos ni números largos (ADR-024).
        await votar({
          conversacionId,
          mensajeId,
          valor: 'DOWN',
          comentario: 'Llámenme al 300 123 4567 o a ana@correo.co',
        });
        expect(
          (await contexto.bd.feedback.findUniqueOrThrow({ where: { messageId: mensajeId! } }))
            .comentario,
        ).toBe('Llámenme al [número] o a [correo]');

        // Si la sesión se cerró (la supresión la cierra con la sesión en fila), el voto que
        // esperaba no guarda nada (docs/03 §31). La guardia ya la rechaza: se llama al servicio.
        const { clientSessionId } = await contexto.bd.conversation.findUniqueOrThrow({
          where: { id: conversacionId! },
          select: { clientSessionId: true },
        });
        const sesionCerrada = await contexto.bd.clientSession.update({
          where: { id: clientSessionId! },
          data: { revokedAt: new Date() },
          select: { id: true, priceListId: true, clientId: true },
        });
        await expect(
          contexto.app.get(RetroalimentacionService).votar(
            {
              id: sesionCerrada.id,
              priceListId: sesionCerrada.priceListId,
              clienteVerificadoId: sesionCerrada.clientId!,
            },
            { conversacionId: conversacionId!, mensajeId: mensajeId!, valor: 'UP' },
          ),
        ).rejects.toMatchObject({ codigo: 'no_encontrado' });
        expect(
          await contexto.bd.feedback.findUniqueOrThrow({ where: { messageId: mensajeId! } }),
        ).toMatchObject({ valor: 'DOWN', comentario: 'Llámenme al [número] o a [correo]' });
      },
      opciones,
    );
  });
});
