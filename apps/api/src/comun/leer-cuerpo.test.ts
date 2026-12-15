import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { ErrorApi } from './error-api.js';
import { leerCuerpo } from './leer-cuerpo.js';

const pasado = () => new ErrorApi(413, 'demasiado_grande', 'Muy grande.');

describe('leerCuerpo', () => {
  it('junta el cuerpo completo', async () => {
    const flujo = new PassThrough();
    const lectura = leerCuerpo(flujo, 10, pasado);
    flujo.write(Buffer.from('hola '));
    flujo.end(Buffer.from('mundo'));
    expect((await lectura).toString()).toBe('hola mundo');
  });

  it('corta con el error del tope apenas lo pasa', async () => {
    const flujo = new PassThrough();
    const lectura = leerCuerpo(flujo, 4, pasado);
    flujo.write(Buffer.from('12345'));
    await expect(lectura).rejects.toMatchObject({ codigo: 'demasiado_grande' });
  });

  // Auditoría de la 3.4: si el cliente cortaba mientras se revisaba la sesión, los eventos ya
  // habían pasado y la promesa no terminaba nunca (el cupo de lecturas quedaba ocupado).
  it('termina si el flujo ya estaba destruido', async () => {
    const flujo = new PassThrough();
    flujo.destroy();
    await expect(leerCuerpo(flujo, 10, pasado)).rejects.toMatchObject({
      codigo: 'solicitud_invalida',
    });
  });

  it('termina si el flujo se cierra antes del final', async () => {
    const flujo = new PassThrough();
    const lectura = leerCuerpo(flujo, 10, pasado);
    flujo.write(Buffer.from('ab'));
    flujo.destroy();
    await expect(lectura).rejects.toMatchObject({ codigo: 'solicitud_invalida' });
  });

  it('termina si el flujo falla', async () => {
    const flujo = new PassThrough();
    const lectura = leerCuerpo(flujo, 10, pasado);
    flujo.destroy(new Error('aborted'));
    await expect(lectura).rejects.toMatchObject({ codigo: 'solicitud_invalida' });
  });
});
