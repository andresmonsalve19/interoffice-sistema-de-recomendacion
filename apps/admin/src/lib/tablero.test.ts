import { describe, expect, it } from 'vitest';
import {
  cambioEnPuntos,
  cambioPorcentual,
  consultaTablero,
  dondeSePierden,
  type Embudo,
  horasDelMapa,
  nivelMapa,
  pasosDelEmbudo,
  resumenMapa,
  textoCelda,
  textoCorreosPorTipo,
  textoMinutos,
} from './tablero';

const embudo = (valores: Partial<Embudo> = {}): Embudo => ({
  entran: 410,
  identifican: 268,
  conversan: 132,
  agregan: 64,
  cotizan: 41,
  reciben: 38,
  mensajesHastaCotizar: null,
  minutosHastaCotizar: null,
  quitadosVeces: 0,
  quitados: [],
  ...valores,
});

describe('tablero del Inicio', () => {
  it('el cambio frente al periodo anterior', () => {
    expect(cambioPorcentual(112, 100)).toEqual({ sentido: 'sube', texto: '12 %' });
    expect(cambioPorcentual(92, 100)).toEqual({ sentido: 'baja', texto: '8 %' });
    expect(cambioPorcentual(100, 100)).toEqual({ sentido: 'igual', texto: 'Igual' });
    expect(cambioPorcentual(5, 0)).toEqual({
      sentido: 'nuevo',
      texto: 'En el periodo anterior no hubo',
    });
    expect(cambioPorcentual(0, 0).sentido).toBe('nuevo');
    expect(cambioEnPuntos(31.2, 33.2)).toEqual({ sentido: 'baja', texto: '2 puntos' });
    expect(cambioEnPuntos(31, 30)).toEqual({ sentido: 'sube', texto: '1 punto' });
    expect(cambioEnPuntos(null, 30)).toBeNull();
  });

  it('el embudo: porcentaje del paso anterior y dónde se pierden más', () => {
    const pasos = pasosDelEmbudo(embudo());
    expect(pasos.map((p) => p.pct)).toEqual([null, 65, 49, 48, 64, 93]);
    expect(pasos[0]?.ancho).toBe(100);
    const perdida = dondeSePierden(pasos);
    expect(perdida?.desde.nombre).toBe('Conversan');
    expect(perdida?.hasta.nombre).toBe('Agregan al carrito');
    expect(perdida?.quedan).toBe(68);
    // Sin nadie, no hay dónde se pierdan.
    expect(
      dondeSePierden(
        pasosDelEmbudo(
          embudo({ entran: 0, identifican: 0, conversan: 0, agregan: 0, cotizan: 0, reciben: 0 }),
        ),
      ),
    ).toBeNull();
  });

  it('el mapa de horarios: tono por cuartos del máximo, horas según los datos y resumen', () => {
    expect(nivelMapa(0, 10)).toBe(0);
    expect(nivelMapa(1, 10)).toBe(1);
    expect(nivelMapa(5, 10)).toBe(2);
    expect(nivelMapa(10, 10)).toBe(4);
    const mapa = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
    expect(horasDelMapa(mapa)).toEqual([7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
    expect(resumenMapa(mapa)).toBe('Sin conversaciones en el periodo.');
    mapa[1]![9] = 3;
    mapa[1]![22] = 2;
    mapa[3]![10] = 1;
    expect(horasDelMapa(mapa).at(-1)).toBe(22);
    expect(horasDelMapa(mapa)[0]).toBe(7);
    expect(resumenMapa(mapa)).toBe(
      '6 conversaciones en el periodo. Más concurrida: martes a las 9:00, con 3 conversaciones.',
    );
    expect(textoCelda(0, 7, 1)).toBe('lunes 7:00 · 1 conversación');
  });

  it('textos del correo y del tiempo', () => {
    expect(textoCorreosPorTipo({ COTIZACION: 14, CONTRASENA_CLIENTE: 24 })).toBe(
      '24 avisos de contraseña y 14 cotizaciones',
    );
    expect(textoCorreosPorTipo({ COTIZACION: 1 })).toBe('1 cotización');
    expect(textoCorreosPorTipo({})).toBe('Ningún correo enviado');
    expect(textoMinutos(0.4)).toBe('menos de 1 min');
    expect(textoMinutos(6.2)).toBe('6 min');
    expect(textoMinutos(80)).toBe('1 h 20 min');
  });

  it('la consulta lleva el periodo, la comparación y los filtros', () => {
    expect(
      consultaTablero(
        { desde: '2026-12-01', hasta: '2026-12-15' },
        { desde: '2026-11-01', hasta: '2026-11-15' },
        { lista: '2', tipo: '' },
        { dias: '60' },
      ),
    ).toBe(
      '?desde=2026-12-01&hasta=2026-12-15&compDesde=2026-11-01&compHasta=2026-11-15&lista=2&dias=60',
    );
  });
});
