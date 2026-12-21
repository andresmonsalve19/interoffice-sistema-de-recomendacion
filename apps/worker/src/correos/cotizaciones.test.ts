import type { ClientePrisma } from '@interoffice/db';
import { OPCIONES_COLA_COTIZACION } from '@interoffice/shared';
import { describe, expect, it, vi } from 'vitest';
import { enviadorSmtp, enviarCotizacion, esUltimoIntento } from './cotizaciones.js';

vi.mock('@interoffice/cotizacion', () => ({
  cargarCotizacion: () => Promise.resolve({ numero: 7 }),
  correoCotizacion: () => ({ asunto: 'Asunto', texto: 'Texto' }),
  generarPdf: () => Promise.resolve(Buffer.from('%PDF-')),
  nombreArchivo: (numero: number) => `cotizacion-${String(numero).padStart(6, '0')}.pdf`,
}));

const ID = '01900000-0000-7000-8000-000000000001';

/** Una BD de mentiras con solo lo que usa `enviarCotizacion`. */
function bdFalsa(opciones: { leer?: () => Promise<unknown>; marcar?: () => Promise<unknown> }) {
  const marcas: unknown[] = [];
  const bd = {
    quote: {
      findUnique:
        opciones.leer ??
        (() =>
          Promise.resolve({
            envioEstado: 'PENDIENTE',
            enviadaA: ['cliente@prueba.test'],
            copiaA: null,
            otrosPara: [],
            cc: [],
            cco: [],
          })),
      update: vi.fn(opciones.marcar ?? (() => Promise.resolve({}))),
      updateMany: vi.fn((args: unknown) => {
        marcas.push(args);
        return Promise.resolve({ count: 1 });
      }),
    },
  };
  return { bd: bd as unknown as ClientePrisma, marcas, update: bd.quote.update };
}

const enviadorOk = { enviar: () => Promise.resolve() };

describe('enviarCotizacion (sin BD)', () => {
  it('si el correo salió pero no se puede guardar ENVIADA, no lanza: un reintento lo repetiría', async () => {
    const enviar = vi.fn(() => Promise.resolve());
    const { bd, update } = bdFalsa({ marcar: () => Promise.reject(new Error('BD caída')) });
    const pausas: number[] = [];
    const pausa = (intento: number) => (pausas.push(intento), 0);
    expect(await enviarCotizacion(bd, { enviar }, ID, { ultimoIntento: false, pausa })).toBe(
      'SIN_MARCA',
    );
    expect(enviar).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(3);
    // Espera antes del 2.º y del 3.er intento: un corte breve no gasta los tres de una vez.
    expect(pausas).toEqual([2, 3]);
  });

  it('si la marca falla una vez y luego entra, queda ENVIADA', async () => {
    let fallas = 1;
    const { bd } = bdFalsa({
      marcar: () => (fallas-- > 0 ? Promise.reject(new Error('corte')) : Promise.resolve({})),
    });
    expect(
      await enviarCotizacion(bd, enviadorOk, ID, { ultimoIntento: false, pausa: () => 0 }),
    ).toBe('ENVIADA');
  });

  it('una cotización guardada sin correo por un tope no se envía', async () => {
    const enviar = vi.fn(() => Promise.resolve());
    const { bd } = bdFalsa({
      leer: () => Promise.resolve({ envioEstado: 'NO_ENVIADA', enviadaA: ['x@prueba.test'] }),
    });
    expect(await enviarCotizacion(bd, { enviar }, ID, { ultimoIntento: false })).toBe('NO_EXISTE');
    expect(enviar).not.toHaveBeenCalled();
  });

  it('en el último intento la deja FALLIDA aunque falle la lectura, no solo el SMTP', async () => {
    const { bd, marcas } = bdFalsa({ leer: () => Promise.reject(new Error('BD caída')) });
    await expect(enviarCotizacion(bd, enviadorOk, ID, { ultimoIntento: true })).rejects.toThrow(
      'BD caída',
    );
    expect(marcas).toEqual([
      { where: { id: ID, envioEstado: { not: 'ENVIADA' } }, data: { envioEstado: 'FALLIDA' } },
    ]);
  });

  it('antes del último intento no la marca: pg-boss reintenta', async () => {
    const { bd, marcas } = bdFalsa({ leer: () => Promise.reject(new Error('BD caída')) });
    await expect(enviarCotizacion(bd, enviadorOk, ID, { ultimoIntento: false })).rejects.toThrow();
    expect(marcas).toEqual([]);
  });
});

describe('esUltimoIntento', () => {
  it('el primer intento es 0 y el último es retryLimit', () => {
    const limite = OPCIONES_COLA_COTIZACION.retryLimit;
    expect(esUltimoIntento(0)).toBe(false);
    expect(esUltimoIntento(limite - 1)).toBe(false);
    expect(esUltimoIntento(limite)).toBe(true);
  });
});

const solo = (correo: string) => ({ para: [correo], cc: [], cco: [] });

describe('enviadorSmtp', () => {
  it('responde al correo de Configuración, luego al del .env y luego a comercial', async () => {
    const replyTo: unknown[] = [];
    const transporte = {
      sendMail: (mensaje: { replyTo?: unknown }) => {
        replyTo.push(mensaje.replyTo);
        return Promise.resolve();
      },
    };
    const base = {
      destinos: solo('c@prueba.test'),
      asunto: 'A',
      texto: 'T',
      adjunto: { nombre: 'a.pdf', datos: Buffer.from('%PDF-') },
    };
    const conEntorno = enviadorSmtp(transporte, 'r@x.test', 'viejo@x.test', 'piloto@x.test');
    await conEntorno.enviar({ ...base, respuestas: 'panel@x.test', comercial: 'com@x.test' });
    await conEntorno.enviar({ ...base, respuestas: null, comercial: 'com@x.test' });
    const sinEntorno = enviadorSmtp(transporte, 'r@x.test', 'viejo@x.test');
    await sinEntorno.enviar({ ...base, respuestas: null, comercial: 'com@x.test' });
    await sinEntorno.enviar(base);
    expect(replyTo).toEqual(['panel@x.test', 'piloto@x.test', 'com@x.test', 'viejo@x.test']);
  });

  it('envía el PDF adjunto desde el remitente fijo, con respuesta a comercial', async () => {
    const enviados: object[] = [];
    const enviador = enviadorSmtp(
      {
        sendMail: (mensaje) => {
          enviados.push(mensaje);
          return Promise.resolve();
        },
      },
      'Interoffice <no-responder@interoffice.localhost>',
      'comercial@interoffice.com.co',
    );
    const datos = Buffer.from('%PDF-1.7');
    await enviador.enviar({
      destinos: solo('cliente@prueba.test'),
      asunto: 'Asunto',
      texto: 'Texto',
      adjunto: { nombre: 'cotizacion-000001.pdf', datos },
    });
    expect(enviados).toEqual([
      {
        from: 'Interoffice <no-responder@interoffice.localhost>',
        to: ['cliente@prueba.test'],
        replyTo: 'comercial@interoffice.com.co',
        subject: 'Asunto',
        text: 'Texto',
        attachments: [
          { filename: 'cotizacion-000001.pdf', content: datos, contentType: 'application/pdf' },
        ],
      },
    ]);
  });

  it('las respuestas van al correo que se le indique (CORREO_RESPUESTAS)', async () => {
    const enviados: { replyTo?: string }[] = [];
    const enviador = enviadorSmtp(
      {
        sendMail: (mensaje) => {
          enviados.push(mensaje);
          return Promise.resolve();
        },
      },
      'Interoffice <no-responder@interoffice.localhost>',
      'respuestas@prueba.test',
    );
    await enviador.enviar({
      destinos: solo('cliente@prueba.test'),
      asunto: 'Asunto',
      texto: 'Texto',
      adjunto: { nombre: 'cotizacion-000001.pdf', datos: Buffer.from('%PDF-1.7') },
    });
    expect(enviados[0]?.replyTo).toBe('respuestas@prueba.test');
  });

  it('los agregados van en Para y Copia; la copia oculta, en bcc, y vacías no van', async () => {
    const enviados: object[] = [];
    const contados: number[] = [];
    const enviador = enviadorSmtp(
      {
        sendMail: (mensaje) => {
          enviados.push(mensaje);
          return Promise.resolve();
        },
      },
      'Interoffice <no-responder@interoffice.localhost>',
      'comercial@interoffice.com.co',
      null,
      (_tipo, destinatarios) => Promise.resolve(void contados.push(destinatarios)),
    );
    const mensaje = {
      asunto: 'Asunto',
      texto: 'Texto',
      adjunto: { nombre: 'cotizacion-000001.pdf', datos: Buffer.from('%PDF-1.7') },
    };
    await enviador.enviar({
      ...mensaje,
      destinos: {
        para: ['cliente@prueba.test', 'jefe@prueba.test'],
        cc: ['caja@prueba.test'],
        cco: ['ventas@prueba.test'],
      },
    });
    await enviador.enviar({ ...mensaje, destinos: solo('cliente@prueba.test') });
    expect(enviados[0]).toMatchObject({
      to: ['cliente@prueba.test', 'jefe@prueba.test'],
      cc: ['caja@prueba.test'],
      bcc: ['ventas@prueba.test'],
    });
    expect(enviados[1]).toMatchObject({ to: ['cliente@prueba.test'] });
    expect(enviados[1]).not.toHaveProperty('cc');
    expect(enviados[1]).not.toHaveProperty('bcc');
    // El proveedor cuenta cada destinatario.
    expect(contados).toEqual([4, 1]);
  });
});
