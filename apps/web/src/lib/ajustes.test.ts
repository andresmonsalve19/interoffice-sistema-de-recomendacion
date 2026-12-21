import { afterEach, describe, expect, it, vi } from 'vitest';
import { AJUSTES_ORIGINALES, ajustes, cargarAjustes, reiniciarAjustes } from './ajustes';
import { horaDeCierre } from './inactividad';

const pedirApi = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ pedirApi }));

const MINUTO = 60_000;

describe('ajustes de Configuración en la web (ADR-042)', () => {
  afterEach(() => {
    reiniciarAjustes();
    pedirApi.mockReset();
  });

  it('toma los de la API y pone los minutos sin uso', async () => {
    const datos = {
      contacto: {
        asesores: [{ nombre: 'Ana Pérez', telefono: '300 111 22 33' }],
        correo: 'v@x.test',
        direccionBodega: 'Calle 1',
        textoWhatsapp: 'Hola, soy {nombre}.',
      },
      limites: { minutosSinUso: 15, largoMensaje: 500, largoComentario: 200 },
      cotizacion: { ...AJUSTES_ORIGINALES.cotizacion, maxUnidadesLinea: 50 },
    };
    pedirApi.mockResolvedValue(datos);
    await cargarAjustes();
    expect(pedirApi).toHaveBeenCalledWith('configuracion');
    expect(ajustes()).toEqual(datos);
    expect(horaDeCierre(0)).toBe(13 * MINUTO);
  });

  it('una respuesta rara o un fallo dejan los originales', async () => {
    pedirApi.mockResolvedValue({ contacto: { asesores: 'no' } });
    await cargarAjustes();
    expect(ajustes()).toBe(AJUSTES_ORIGINALES);
    reiniciarAjustes();
    pedirApi.mockRejectedValue(new Error('sin red'));
    await cargarAjustes();
    expect(ajustes()).toBe(AJUSTES_ORIGINALES);
  });
});
