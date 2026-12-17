import { describe, expect, it } from 'vitest';
import {
  CORREOS_EDITABLES,
  GRUPOS_AJUSTES,
  IDS_CORREOS,
  problemasCorreo,
  rellenarCorreo,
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
    expect(
      valoresVigentes('empresa', { correoComercial: 'no-es-correo', otroTelefonoComercial: null })
        .otroTelefonoComercial,
    ).toBeNull();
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
        'del PDF, o comuníquese con comercial: 1 o 2, c@x.co.',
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
    expect(Object.keys(CORREOS_EDITABLES)).toHaveLength(5);
  });
});
