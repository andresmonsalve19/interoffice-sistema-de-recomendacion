import { describe, expect, it } from 'vitest';
import {
  admiteDestinos,
  contarDestinos,
  CORREOS_EDITABLES,
  destinosVigentes,
  GRUPOS_AJUSTES,
  IDS_CORREOS,
  MAX_DESTINOS_CORREO,
  problemasCorreo,
  rellenarCorreo,
  repartirDestinos,
  textoOriginal,
  textoVigente,
  valoresOriginales,
  valoresVigentes,
  valorValido,
  type DefinicionAjuste,
} from './ajustes.js';

describe('ajustes', () => {
  it('cada original cumple su propia definición', () => {
    for (const grupo of Object.values(GRUPOS_AJUSTES)) {
      for (const d of Object.values(grupo) as DefinicionAjuste[]) {
        expect(valorValido(d, d.original)).toBe(true);
      }
    }
  });

  it('en la seguridad y las importaciones el original es el tope (decisión del usuario)', () => {
    for (const grupo of ['seguridad', 'importaciones'] as const) {
      for (const [clave, d] of Object.entries(GRUPOS_AJUSTES[grupo])) {
        if (d.tipo !== 'numero') continue;
        // El bloqueo protege más cuanto más dura: su original es el mínimo.
        if (clave === 'minutosPrimerBloqueo') expect(d.original).toBe(d.min);
        else expect(d.original).toBe(d.max);
      }
    }
  });

  it('valoresVigentes toma lo guardado que cumple y el original para lo demás', () => {
    const vigentes = valoresVigentes('seguridad', {
      minutosSinUso: 15,
      horasMaximas: 99,
      intentosBloqueo: '3',
      sobra: 1,
    });
    expect(vigentes).toEqual({ ...valoresOriginales('seguridad'), minutosSinUso: 15 });
    expect(valoresVigentes('empresa', null)).toEqual(valoresOriginales('empresa'));
    // Lo guardado hasta la 0.26: los teléfonos sueltos valen como asesores sin nombre.
    expect(
      valoresVigentes('empresa', {
        correoComercial: 'no-es-correo',
        telefonoComercial: '300 111 22 33',
        otroTelefonoComercial: null,
      }),
    ).toMatchObject({
      correoComercial: valoresOriginales('empresa').correoComercial,
      asesores: [{ nombre: null, telefono: '300 111 22 33' }],
    });
    // Una lista que no sirve (vacía, repetida) no se usa.
    for (const asesores of [[], [{ nombre: 'Ana', telefono: 'llame ya' }]]) {
      expect(valoresVigentes('empresa', { asesores }).asesores).toEqual(
        valoresOriginales('empresa').asesores,
      );
    }
  });

  it('los correos originales dan el texto de antes', () => {
    const cotizacion = textoOriginal('cotizacion');
    const valores = {
      numero: '000123',
      subtotal: '$ 1',
      iva_porcentaje: '19',
      iva: '$ 2',
      total: '$ 3',
      nota_confirmacion: '',
      telefonos: '1 o 2',
      correo_comercial: 'c@x.co',
    };
    expect(rellenarCorreo(cotizacion.cuerpo, valores)).toBe(
      [
        'Adjuntamos la cotización N.º 000123 que pidió en el asesor de Interoffice.',
        '',
        'Subtotal: $ 1',
        'IVA 19 %: $ 2',
        'Total: $ 3',
        '',
        'Para hacer el pedido, envíe la orden de compra como indican las condiciones comerciales',
        'del PDF, o comuníquese con comercial (1 o 2) o escriba a c@x.co.',
        '',
        'Si usted no pidió esta cotización, ignore este correo.',
      ].join('\n'),
    );
    const alerta = rellenarCorreo(textoOriginal('alerta_gasto').cuerpo, {
      umbrales: '- a\n- b',
      consecuencia: '',
    });
    expect(alerta).toBe(
      [
        'El gasto de la IA del asesor de Interoffice alcanzó estos umbrales:',
        '',
        '- a',
        '- b',
        '',
        'El detalle está en el panel, en Gasto de IA.',
        '',
        'Este aviso es automático; no responda este correo.',
      ].join('\n'),
    );
  });

  it('un correo no lleva direcciones web escritas a mano ni {enlace} repetido o en el asunto', () => {
    const base = textoOriginal('enlace_recuperacion');
    const con = (cuerpo: string, asuntos = base.asuntos) =>
      problemasCorreo('enlace_recuperacion', { asuntos, cuerpo });
    expect(con(`${base.cuerpo}\nO entre a https://otro.co`)).toContain(
      'No escriba direcciones web: los enlaces los pone el sistema.',
    );
    expect(con(`${base.cuerpo}\nwww.ejemplo.net`)).toHaveLength(1);
    expect(con(`${base.cuerpo}\nentre a recuperar-clave.com ya`)).toHaveLength(1);
    expect(con(`${base.cuerpo}\n{enlace}`)).toEqual(['Ponga {enlace} una sola vez.']);
    expect(con(base.cuerpo, ['Abra {enlace}'])).toEqual([
      '{enlace} va en el texto, no en el asunto.',
    ]);
    // Un correo escrito, la razón social o una abreviatura no son direcciones web.
    expect(con(`${base.cuerpo}\nEscriba a ventas@interoffice.com.co. Gracias, S.A.S.`)).toEqual([]);
  });

  it('un correo editado sin la variable requerida o con una extraña no sirve', () => {
    for (const id of IDS_CORREOS) expect(problemasCorreo(id, textoOriginal(id))).toEqual([]);
    const sinNumero = { asuntos: ['Hola'], cuerpo: 'Total: {total}' };
    expect(problemasCorreo('cotizacion', sinNumero)).toHaveLength(1);
    expect(problemasCorreo('cotizacion', { asuntos: ['{x}'], cuerpo: '{numero}' })[0]).toContain(
      '{x}',
    );
    // Guardado inválido: vale el original.
    expect(textoVigente('cotizacion', sinNumero)).toEqual(textoOriginal('cotizacion'));
    expect(
      textoVigente('cotizacion', { asuntos: ['N.º {numero}'], cuerpo: 'Va {numero}' }),
    ).toEqual({ asuntos: ['N.º {numero}'], cuerpo: 'Va {numero}' });
    expect(Object.keys(CORREOS_EDITABLES)).toHaveLength(6);
  });

  it('el texto de WhatsApp solo acepta sus palabras', () => {
    const def = GRUPOS_AJUSTES.empresa.textoWhatsapp;
    expect(valorValido(def, def.original)).toBe(true);
    expect(valorValido(def, 'Hola, soy {nombre}.')).toBe(true);
    expect(valorValido(def, 'Hola, soy {documento}.')).toBe(false);
  });
});

describe('los destinatarios de un correo (ADR-050)', () => {
  it('el enlace de la contraseña no admite copias, aunque estén en la BD', () => {
    const guardado = { para: ['x@otro.co'], cc: [], cco: ['y@otro.co'] };
    expect(admiteDestinos('enlace_recuperacion')).toBe(false);
    expect(destinosVigentes('enlace_recuperacion', guardado)).toEqual({
      para: [],
      cc: [],
      cco: [],
    });
    expect(destinosVigentes('cotizacion', guardado)).toEqual(guardado);
  });

  it('descarta lo que no es un correo y lo que pasa del máximo', () => {
    const muchos = Array.from({ length: MAX_DESTINOS_CORREO + 3 }, (_, i) => `a${i}@x.co`);
    expect(
      destinosVigentes('cotizacion', { para: 'a@x.co', cc: ['a@x.co, b@x.co', 7], cco: muchos }),
    ).toEqual({ para: [], cc: [], cco: muchos.slice(0, MAX_DESTINOS_CORREO) });
    expect(destinosVigentes('cotizacion', null)).toEqual({ para: [], cc: [], cco: [] });
  });

  it('reparte sin repetir a nadie: Para gana a Copia, y Copia a Copia oculta', () => {
    const r = repartirDestinos(['cliente@x.co'], {
      para: ['a@x.co', 'Cliente@x.co'],
      cc: ['a@x.co', 'b@x.co'],
      cco: ['b@x.co', 'cliente@x.co', 'c@x.co'],
    });
    expect(r).toEqual({ para: ['cliente@x.co', 'a@x.co'], cc: ['b@x.co'], cco: ['c@x.co'] });
    expect(contarDestinos(r)).toBe(4);
  });
});
