import { describe, expect, it, vi } from 'vitest';
import type { AvisoAdmin } from './alertas-gasto.js';
import { avisarCambioCopia, redactarAvisoCopia } from './aviso-copia.js';

function bdCon(correos: string[]) {
  const findMany = vi.fn(() => Promise.resolve(correos.map((email) => ({ email }))));
  return { bd: { adminUser: { findMany } } as never, findMany };
}

describe('el aviso del cambio de la copia a comercial', () => {
  it('dice el antes y el ahora enmascarados, y «nadie» si estaba o queda vacío', () => {
    const { asunto, texto } = redactarAvisoCopia({ antes: null, despues: 'v***@ejemplo.co' });
    expect(asunto).toBe('Cambió el correo que recibe copia de las cotizaciones');
    expect(texto).toContain('Antes: nadie');
    expect(texto).toContain('Ahora: v***@ejemplo.co');
    expect(redactarAvisoCopia({ antes: 'v***@ejemplo.co', despues: null }).texto).toContain(
      'Ahora: nadie',
    );
  });

  it('va a todos los admins activos en un solo envío', async () => {
    const { bd, findMany } = bdCon(['a@ejemplo.co', 'b@ejemplo.co']);
    const enviados: AvisoAdmin[] = [];
    const r = await avisarCambioCopia(
      bd,
      { enviar: (aviso) => Promise.resolve(void enviados.push(aviso)) },
      { antes: 'v***@ejemplo.co', despues: 'x***@otro.co' },
    );
    expect(r).toEqual({ estado: 'ENVIADO', admins: 2 });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { activo: true } }));
    expect(enviados).toHaveLength(1);
    expect(enviados[0]?.para).toEqual(['a@ejemplo.co', 'b@ejemplo.co']);
  });

  it('no envía un correo completo ni datos de más, ni sin admins', async () => {
    const enviar = vi.fn(() => Promise.resolve());
    const { bd } = bdCon(['a@ejemplo.co']);
    expect(
      await avisarCambioCopia(bd, { enviar }, { antes: null, despues: 'ventas@ejemplo.co' }),
    ).toEqual({ estado: 'INVALIDO' });
    expect(
      await avisarCambioCopia(bd, { enviar }, { antes: null, despues: null, otro: 1 }),
    ).toEqual({ estado: 'INVALIDO' });
    expect(
      await avisarCambioCopia(bdCon([]).bd, { enviar }, { antes: null, despues: 'v***@e.co' }),
    ).toEqual({ estado: 'SIN_DESTINATARIOS' });
    expect(enviar).not.toHaveBeenCalled();
  });

  it('si el SMTP falla, lanza para que la cola lo reintente', async () => {
    const { bd } = bdCon(['a@ejemplo.co']);
    const enviar = vi.fn(() => Promise.reject(new Error('caído')));
    await expect(
      avisarCambioCopia(bd, { enviar }, { antes: null, despues: 'v***@e.co' }),
    ).rejects.toThrow('caído');
  });
});
