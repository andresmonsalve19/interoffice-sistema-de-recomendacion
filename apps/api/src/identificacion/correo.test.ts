import { type DestinosCorreo, destinosVigentes, type IdCorreo } from '@interoffice/shared';
import { describe, expect, it } from 'vitest';
import type { AjustesService } from '../ajustes/ajustes.service.js';
import { ENTORNO_PRUEBA } from '../entorno.prueba.js';
import { CORREOS_ORIGINALES, CorreoSmtp } from './correo.js';

/** Un `CorreoSmtp` que guarda lo que enviaría, con estos destinatarios en la BD para todo correo. */
function correoCon(guardado: DestinosCorreo) {
  const enviados: Record<string, unknown>[] = [];
  const ajustes = {
    ...CORREOS_ORIGINALES,
    leerDestinos: (id: IdCorreo) => Promise.resolve(destinosVigentes(id, guardado)),
  } as unknown as AjustesService;
  const correo = new CorreoSmtp(ENTORNO_PRUEBA, ajustes);
  Object.assign(correo, {
    transporte: {
      sendMail: (mensaje: Record<string, unknown>) => Promise.resolve(enviados.push(mensaje)),
    },
  });
  return { correo, enviados };
}

describe('los destinatarios de los correos del cliente (ADR-050)', () => {
  const guardado = { para: ['jefe@x.co'], cc: ['caja@x.co'], cco: ['ventas@x.co'] };

  it('los avisos de la contraseña llevan los del panel, y el cliente siempre', async () => {
    const { correo, enviados } = correoCon(guardado);
    await correo.enviarAvisoContrasena('cliente@x.co');
    await correo.enviarAvisoContrasenaCambiada('cliente@x.co');
    for (const enviado of enviados) {
      expect(enviado).toMatchObject({
        to: ['cliente@x.co', 'jefe@x.co'],
        cc: ['caja@x.co'],
        bcc: ['ventas@x.co'],
      });
    }
    expect(enviados).toHaveLength(2);
  });

  it('el enlace para cambiar la contraseña sale solo al cliente', async () => {
    const { correo, enviados } = correoCon(guardado);
    await correo.enviarEnlaceRecuperacion('cliente@x.co', 'https://x.co/r#1');
    expect(enviados[0]).toMatchObject({ to: ['cliente@x.co'] });
    expect(enviados[0]).not.toHaveProperty('cc');
    expect(enviados[0]).not.toHaveProperty('bcc');
  });
});
