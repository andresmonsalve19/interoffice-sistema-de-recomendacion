import { describe, expect, it, vi } from 'vitest';
import { enviarYAnotar } from './registro-correos.js';

describe('enviarYAnotar (ADR-044)', () => {
  it('anota el tipo, los destinatarios y si salió; el error del envío sigue', async () => {
    const create = vi.fn(() => Promise.resolve({}));
    const bd = { emailSent: { create } } as never;
    await enviarYAnotar(bd, 'RECUPERACION', 1, () => Promise.resolve());
    await expect(
      enviarYAnotar(bd, 'CUENTA_ADMIN', 1, () => Promise.reject(new Error('SMTP caído'))),
    ).rejects.toThrow('SMTP caído');
    expect(create.mock.calls).toEqual([
      [{ data: { tipo: 'RECUPERACION', destinatarios: 1, ok: true } }],
      [{ data: { tipo: 'CUENTA_ADMIN', destinatarios: 1, ok: false } }],
    ]);
  });

  it('si no se puede anotar, el correo igual cuenta como enviado', async () => {
    const bd = { emailSent: { create: () => Promise.reject(new Error('BD caída')) } } as never;
    await expect(
      enviarYAnotar(bd, 'CONTRASENA_CLIENTE', 1, () => Promise.resolve()),
    ).resolves.toBeUndefined();
    await expect(enviarYAnotar(undefined, 'COTIZACION', 1, () => Promise.resolve())).resolves.toBe(
      undefined,
    );
  });
});
