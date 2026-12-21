import { describe, expect, it, vi } from 'vitest';
import { enviadorAvisosSmtp } from './alertas-gasto.js';
import { enviadorSmtp } from './cotizaciones.js';
import { conRegistro, registroEnBd } from './registro.js';

describe('correos anotados por tipo (ADR-044)', () => {
  it('anota si salió o falló, y el error del envío sigue', async () => {
    const registrar = vi.fn(() => Promise.resolve());
    await conRegistro(registrar, 'COTIZACION', 2, () => Promise.resolve());
    await expect(
      conRegistro(registrar, 'AVISO_ADMIN', 3, () => Promise.reject(new Error('SMTP caído'))),
    ).rejects.toThrow('SMTP caído');
    expect(registrar.mock.calls).toEqual([
      ['COTIZACION', 2, true],
      ['AVISO_ADMIN', 3, false],
    ]);
  });

  it('no poder anotarlo no cambia el envío', async () => {
    const log = vi.fn();
    const registrar = registroEnBd(
      { emailSent: { create: () => Promise.reject(new Error('BD caída')) } } as never,
      log,
    );
    await expect(registrar('COTIZACION', 1, true)).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith('[correos] no se pudo anotar un correo: Error');
  });

  it('cuenta los destinatarios como Brevo: cada uno, también la copia oculta', async () => {
    const registrar = vi.fn(() => Promise.resolve());
    const transporte = { sendMail: vi.fn(() => Promise.resolve()) };
    await enviadorSmtp(transporte, 'r@ejemplo.co', 'c@ejemplo.co', null, registrar).enviar({
      destinos: { para: ['a@ejemplo.co'], cc: [], cco: ['comercial@ejemplo.co'] },
      asunto: 'x',
      texto: 'y',
      adjunto: { nombre: 'c.pdf', datos: Buffer.from('') },
    });
    await enviadorAvisosSmtp(transporte, 'r@ejemplo.co', registrar).enviar({
      para: ['a@ejemplo.co', 'b@ejemplo.co'],
      asunto: 'x',
      texto: 'y',
    });
    expect(registrar.mock.calls).toEqual([
      ['COTIZACION', 2, true],
      ['AVISO_ADMIN', 3, true],
    ]);
  });
});
