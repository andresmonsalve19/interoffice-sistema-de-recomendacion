import { describe, expect, it, vi } from 'vitest';
import type { AvisoAdmin } from './alertas-gasto.js';
import { avisarCambioCopia, redactarAvisoAjustes } from './aviso-copia.js';

function bdCon(correos: string[]) {
  const findMany = vi.fn(() => Promise.resolve(correos.map((email) => ({ email }))));
  return { bd: { adminUser: { findMany } } as never, findMany };
}

const NADIE = { para: [], cc: [], cco: [] };
const cambio = (cco: string[]) => ({
  cambio: 'destinos' as const,
  correo: 'cotizacion',
  antes: NADIE,
  despues: { ...NADIE, cco },
});

describe('el aviso del cambio de los destinatarios (ADR-050)', () => {
  it('dice el antes y el ahora enmascarados, y «nadie» si estaba o queda vacío', () => {
    const { asunto, texto } = redactarAvisoAjustes(cambio(['v***@ejemplo.co', 'x***@otro.co']));
    expect(asunto).toBe('Cambió a quién llega el correo «Cotización al cliente»');
    const [antes, ahora] = texto.split('Ahora:');
    expect(antes).toContain('- Copia oculta: nadie');
    expect(ahora).toContain('- Copia oculta: v***@ejemplo.co, x***@otro.co');
    expect(ahora).toContain('- Copia: nadie');
  });

  it('va a todos los admins activos en un solo envío', async () => {
    const { bd, findMany } = bdCon(['a@ejemplo.co', 'b@ejemplo.co']);
    const enviados: AvisoAdmin[] = [];
    const r = await avisarCambioCopia(
      bd,
      { enviar: (aviso) => Promise.resolve(void enviados.push(aviso)) },
      cambio(['x***@otro.co']),
    );
    expect(r).toEqual({ estado: 'ENVIADO', admins: 2 });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { activo: true } }));
    expect(enviados).toHaveLength(1);
    expect(enviados[0]?.para).toEqual(['a@ejemplo.co', 'b@ejemplo.co']);
  });

  it('no envía un correo completo ni datos de más, ni sin admins', async () => {
    const enviar = vi.fn(() => Promise.resolve());
    const { bd } = bdCon(['a@ejemplo.co']);
    expect(await avisarCambioCopia(bd, { enviar }, cambio(['ventas@ejemplo.co']))).toEqual({
      estado: 'INVALIDO',
    });
    expect(await avisarCambioCopia(bd, { enviar }, { ...cambio([]), otro: 1 })).toEqual({
      estado: 'INVALIDO',
    });
    expect(await avisarCambioCopia(bdCon([]).bd, { enviar }, cambio(['v***@e.co']))).toEqual({
      estado: 'SIN_DESTINATARIOS',
    });
    expect(enviar).not.toHaveBeenCalled();
  });

  it('si el SMTP falla, lanza para que la cola lo reintente', async () => {
    const { bd } = bdCon(['a@ejemplo.co']);
    const enviar = vi.fn(() => Promise.reject(new Error('caído')));
    await expect(avisarCambioCopia(bd, { enviar }, cambio(['v***@e.co']))).rejects.toThrow('caído');
  });
});

describe('el aviso de los cambios de Configuración (ADR-042)', () => {
  it('nombra lo que cambió del contacto, sin los valores', () => {
    const { asunto, texto } = redactarAvisoAjustes({
      cambio: 'contacto',
      campos: ['asesores', 'correoRespuestas'],
    });
    expect(asunto).toBe('Cambió el contacto que ven los clientes');
    expect(texto).toContain(
      'cambió en el panel los asesores comerciales (nombres y teléfonos) y el correo que recibe las respuestas',
    );
  });

  it('dice qué texto legal se publicó y su versión', () => {
    const { asunto, texto } = redactarAvisoAjustes({
      cambio: 'texto_legal',
      tipo: 'AUTORIZACION',
      version: '2026-12-21.2',
    });
    expect(asunto).toBe('Se publicó una versión nueva: Autorización de datos');
    expect(texto).toContain('la versión 2026-12-21.2 de «Autorización de datos»');
  });

  it('dice qué correo se editó o volvió al original', () => {
    expect(
      redactarAvisoAjustes({ cambio: 'correo', correo: 'cotizacion', restaurado: false }).asunto,
    ).toBe('Cambió el texto del correo «Cotización al cliente»');
    expect(
      redactarAvisoAjustes({ cambio: 'correo', correo: 'cotizacion', restaurado: true }).texto,
    ).toContain('volvió al texto original');
  });

  it('va a los admins y rechaza campos o correos que no conoce', async () => {
    const enviar = vi.fn(() => Promise.resolve());
    const { bd } = bdCon(['a@ejemplo.co']);
    expect(
      await avisarCambioCopia(bd, { enviar }, { cambio: 'contacto', campos: ['correoComercial'] }),
    ).toEqual({ estado: 'ENVIADO', admins: 1 });
    for (const malo of [
      { cambio: 'contacto', campos: ['razonSocial'] },
      { cambio: 'contacto', campos: [] },
      { cambio: 'correo', correo: 'otro', restaurado: false },
      { cambio: 'contacto', campos: ['correoComercial'], valor: 'x@y.co' },
    ]) {
      expect(await avisarCambioCopia(bd, { enviar }, malo)).toEqual({ estado: 'INVALIDO' });
    }
    expect(enviar).toHaveBeenCalledTimes(1);
  });
});
