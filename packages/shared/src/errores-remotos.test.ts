import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cerrarErroresRemotos,
  esDsnValido,
  iniciarErroresRemotos,
  reportarError,
} from './errores-remotos.js';

const DSN = 'https://abc123def456@o1.ingest.sentry.io/42';

interface Sobre {
  url: string;
  cabeceras: Record<string, string>;
  texto: string;
  evento: Record<string, unknown>;
}

function prender(opciones: { topePorHora?: number; version?: string; falla?: boolean } = {}) {
  const sobres: Sobre[] = [];
  const activo = iniciarErroresRemotos({
    dsn: DSN,
    servicio: 'api',
    entorno: 'production',
    version: opciones.version,
    topePorHora: opciones.topePorHora,
    enviar: (url, cuerpo, cabeceras) => {
      if (opciones.falla) return Promise.reject(new Error('sin red'));
      const texto = typeof cuerpo === 'string' ? cuerpo : new TextDecoder().decode(cuerpo);
      const lineas = texto.split('\n').filter(Boolean);
      const evento = JSON.parse(lineas[2] ?? '{}') as Record<string, unknown>;
      sobres.push({ url, cabeceras, texto, evento });
      return Promise.resolve(200);
    },
  });
  return { activo, sobres };
}

/** Un error como los de Prisma o del SMTP: el mensaje trae datos y credenciales. */
function errorConDatos(mensaje = 'Fallo') {
  const error = new Error(
    `${mensaje} ana.perez@correo.co cédula 1234567890 postgresql://app:clave-secreta@postgres/x`,
  ) as Error & { code: string; meta: unknown };
  error.name = 'PrismaClientKnownRequestError';
  error.code = 'P2002';
  error.meta = { target: ['correo'], valor: 'ana.perez@correo.co' };
  return error;
}

afterEach(async () => {
  await cerrarErroresRemotos();
  vi.restoreAllMocks();
});

describe('errores remotos', () => {
  it('sin DSN queda apagado y reportar no hace nada', () => {
    expect(iniciarErroresRemotos({ servicio: 'api', entorno: 'production' })).toBe(false);
    expect(() => reportarError(new Error('x'))).not.toThrow();
  });

  it('un DSN sin https o mal escrito no prende el reporte', () => {
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(esDsnValido('http://abc@o1.ingest.sentry.io/42')).toBe(false);
    expect(esDsnValido('https://sentry.io')).toBe(false);
    expect(esDsnValido(DSN)).toBe(true);
    expect(
      iniciarErroresRemotos({ dsn: 'http://abc@x/1', servicio: 'api', entorno: 'production' }),
    ).toBe(false);
    expect(aviso).toHaveBeenCalledWith(expect.not.stringContaining('abc'));
  });

  it('manda solo el tipo, el código, la pila y las etiquetas', async () => {
    const { activo, sobres } = prender({ version: 'sha-0123abc' });
    expect(activo).toBe(true);
    reportarError(errorConDatos(), { solicitud: 'req-1a2b', cola: 'enviar-cotizacion' });
    await cerrarErroresRemotos();

    expect(sobres).toHaveLength(1);
    const [sobre] = sobres;
    expect(sobre!.url).toMatch(/^https:\/\/o1\.ingest\.sentry\.io\/api\/42\/envelope\/\?/);
    expect(sobre!.url).toContain('sentry_key=abc123def456');
    expect(sobre!.texto).not.toMatch(
      /ana\.perez|1234567890|clave-secreta|postgresql|correo\b|Fallo/,
    );
    const evento = sobre!.evento as {
      exception: {
        values: Array<{ type: string; value: string; stacktrace?: { frames: object[] } }>;
      };
      tags: Record<string, string>;
      release: string;
      environment: string;
    };
    expect(evento.exception.values).toHaveLength(1);
    expect(evento.exception.values[0]).toMatchObject({
      type: 'PrismaClientKnownRequestError',
      value: 'PrismaClientKnownRequestError P2002',
    });
    expect(evento.tags).toEqual({
      servicio: 'api',
      solicitud: 'req-1a2b',
      cola: 'enviar-cotizacion',
      codigo: 'P2002',
    });
    expect(evento.release).toBe('sha-0123abc');
    expect(evento.environment).toBe('production');
    const marcos = evento.exception.values[0]!.stacktrace!.frames as Array<Record<string, unknown>>;
    expect(marcos.length).toBeGreaterThan(0);
    expect(marcos.at(-1)).toHaveProperty('lineno');
    for (const marco of marcos) {
      expect(Object.keys(marco)).not.toContain('vars');
      expect(Object.keys(marco)).not.toContain('context_line');
    }
    for (const clave of ['request', 'user', 'extra', 'breadcrumbs', 'server_name', 'message']) {
      expect(evento).not.toHaveProperty(clave);
    }
  });

  it('descarta las etiquetas que podrían traer datos y una versión rara', async () => {
    const { sobres } = prender({ version: 'v 1 con espacios' });
    reportarError(new TypeError('x'), {
      correo: 'ana@correo.co',
      'Mala Clave': 'x',
      nota: 'con espacios',
      cola: 'alertas-gasto',
    });
    await cerrarErroresRemotos();
    const evento = sobres[0]!.evento as { tags: Record<string, string>; release?: string };
    expect(evento.tags).toEqual({ servicio: 'api', cola: 'alertas-gasto' });
    expect(evento.release).toBeUndefined();
  });

  it('lo que no es un Error sale solo con su tipo', async () => {
    const { sobres } = prender();
    reportarError({ correo: 'ana@correo.co', clave: 'secreta' });
    reportarError('texto con ana@correo.co');
    await cerrarErroresRemotos();
    expect(sobres.map((s) => s.texto).join('\n')).not.toMatch(/ana@correo|secreta/);
    expect(
      sobres.map(
        (s) =>
          (s.evento as { exception: { values: [{ value: string }] } }).exception.values[0].value,
      ),
    ).toEqual(['Error', 'Error']);
  });

  it('respeta el tope por hora', async () => {
    const { sobres } = prender({ topePorHora: 2 });
    for (const n of [1, 2, 3, 4]) reportarError(new Error(`distinto ${n}`));
    await cerrarErroresRemotos();
    expect(sobres).toHaveLength(2);
  });

  it('una falla al enviar no se propaga', async () => {
    prender({ falla: true });
    expect(() => reportarError(errorConDatos())).not.toThrow();
    await expect(cerrarErroresRemotos()).resolves.toBeUndefined();
  });
});
