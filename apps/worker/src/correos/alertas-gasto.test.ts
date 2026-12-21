import { describe, expect, it } from 'vitest';
import {
  enviadorAvisosSmtp,
  redactar,
  type EstadoDelMes,
  type Pendiente,
} from './alertas-gasto.js';

const dinero = (valor: number) => ({ toNumber: () => valor });

function pendiente(pct: number, gasto: number, mes = '2031-03', tope = 50): Pendiente {
  return { id: `${mes}-${pct}`, mes, pct, gastoUsd: dinero(gasto), topeUsd: dinero(tope) };
}

function estado(cambios: Partial<EstadoDelMes> = {}): EstadoDelMes {
  return {
    mes: '2031-03',
    gastoUsd: 40,
    topeUsd: 50,
    accionAlTope: 'BLOQUEAR',
    economico: null,
    ...cambios,
  };
}

describe('el correo de las alertas de gasto (8.5)', () => {
  it('usa el asunto y el texto de Configuración según el umbral', () => {
    const plantilla = {
      asuntos: ['Umbral {porcentaje} de {mes}', 'Tope de {mes}', '{veces} veces'],
      cuerpo: 'Hola.\n{umbrales}',
    };
    const umbral = redactar([pendiente(80, 40)], estado(), plantilla);
    expect(umbral.asunto).toBe('Umbral 80 de marzo de 2031');
    expect(umbral.texto).toBe('Hola.\n- marzo de 2031: 80 % del tope (US$ 40,00 de US$ 50,00).');
    expect(redactar([pendiente(100, 50)], estado({ gastoUsd: 50 }), plantilla).asunto).toBe(
      'Tope de marzo de 2031',
    );
    expect(redactar([pendiente(200, 100)], estado({ gastoUsd: 100 }), plantilla).asunto).toBe(
      '2 veces',
    );
  });

  it('antes del tope dice qué hará la IA al llegar, según la configuración', () => {
    const antes = [pendiente(80, 40)];
    expect(redactar(antes, estado()).texto).toContain('Al llegar al tope, la IA se detiene.');
    const sinModelo = redactar(antes, estado({ accionAlTope: 'DEGRADAR' }));
    expect(sinModelo.texto).toContain('no hay un modelo económico configurado');
    const conModelo = redactar(
      antes,
      estado({ accionAlTope: 'DEGRADAR', economico: 'OPENAI/modelo-barato' }),
    );
    expect(conModelo.asunto).toBe('Gasto de la IA: 80 % del tope de marzo de 2031');
    expect(conModelo.texto).toContain('pasa al modelo económico (OPENAI/modelo-barato)');
    expect(conModelo.texto).toContain('se detiene al llegar a US$ 100,00');
  });

  it('en el tope: BLOQUEAR detiene, DEGRADAR usa el económico o detiene si no hay', () => {
    const alTope = [pendiente(100, 50)];
    const bloquear = redactar(alTope, estado({ gastoUsd: 50 }));
    expect(bloquear.asunto).toBe('Gasto de la IA: se alcanzó el tope de marzo de 2031');
    expect(bloquear.texto).toContain('Con el tope alcanzado, la IA está detenida');

    const degradar = redactar(
      alTope,
      estado({ gastoUsd: 50, accionAlTope: 'DEGRADAR', economico: 'GOOGLE/modelo-barato' }),
    );
    expect(degradar.texto).toContain('la IA usa el modelo económico (GOOGLE/modelo-barato)');
    expect(degradar.texto).not.toContain('detenida');

    const sinModelo = redactar(alTope, estado({ gastoUsd: 50, accionAlTope: 'DEGRADAR' }));
    expect(sinModelo.texto).toContain('sin un modelo económico configurado, la IA está detenida');
  });

  it('en el techo de DEGRADAR la IA se detiene aunque haya modelo económico', () => {
    const techo = redactar(
      [pendiente(100, 100), pendiente(200, 100)],
      estado({ gastoUsd: 100, accionAlTope: 'DEGRADAR', economico: 'OPENAI/modelo-barato' }),
    );
    expect(techo.asunto).toBe('Gasto de la IA: llegó a 2 veces el tope de marzo de 2031');
    expect(techo.texto).toContain(
      'El gasto llegó a US$ 100,00, 2 veces el tope: la IA está detenida',
    );
    expect(techo.texto).toContain('- marzo de 2031: 200 % del tope (US$ 100,00 de US$ 50,00).');
  });

  it('un aviso atrasado de otro mes no dice lo que hace la IA hoy', () => {
    const viejo = redactar(
      [pendiente(100, 50, '2031-02')],
      estado({ mes: '2031-03', gastoUsd: 0 }),
    );
    expect(viejo.asunto).toBe('Gasto de la IA: se alcanzó el tope de febrero de 2031');
    expect(viejo.texto).not.toContain('la IA se detiene');
    expect(viejo.texto).not.toContain('detenida');
    expect(viejo.texto).toContain('El detalle está en el panel');
  });

  it('el correo lleva a los admins en copia oculta, en un solo envío', async () => {
    const enviados: object[] = [];
    const enviador = enviadorAvisosSmtp(
      { sendMail: (mensaje) => Promise.resolve(enviados.push(mensaje)) },
      'avisos@interoffice.test',
    );
    await enviador.enviar({ para: ['a@prueba.test', 'b@prueba.test'], asunto: 'A', texto: 'T' });
    expect(enviados).toEqual([
      {
        from: 'avisos@interoffice.test',
        to: 'avisos@interoffice.test',
        bcc: ['a@prueba.test', 'b@prueba.test'],
        subject: 'A',
        text: 'T',
      },
    ]);
  });

  it('los destinatarios de Configuración se suman a los admins (ADR-050)', async () => {
    const enviados: object[] = [];
    const contados: number[] = [];
    const enviador = enviadorAvisosSmtp(
      { sendMail: (mensaje) => Promise.resolve(enviados.push(mensaje)) },
      'avisos@interoffice.test',
      (_tipo, destinatarios) => Promise.resolve(void contados.push(destinatarios)),
    );
    await enviador.enviar({
      para: ['a@prueba.test'],
      agregados: {
        para: ['gerencia@prueba.test'],
        cc: ['caja@prueba.test'],
        cco: ['a@prueba.test'],
      },
      asunto: 'A',
      texto: 'T',
    });
    expect(enviados[0]).toMatchObject({
      to: ['gerencia@prueba.test'],
      cc: ['caja@prueba.test'],
      bcc: ['a@prueba.test'],
    });
    expect(contados).toEqual([3]);
  });
});
