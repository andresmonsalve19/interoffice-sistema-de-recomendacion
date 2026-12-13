import { VERSION_HABEAS_DATA } from '@interoffice/shared';
import { describe, expect, it } from 'vitest';
import {
  erroresDeDetalles,
  esCodigoValido,
  normalizarCodigo,
  revisarDocumento,
  revisarRegistro,
  separarNitConDv,
} from './identificacion';

const persona = {
  tipo: 'PERSONA_NATURAL',
  tipoDoc: 'CC',
  documento: '9990000001',
  dv: '',
} as const;
// Datos ficticios de context/08: NIT 999000001, DV 2.
const empresa = { tipo: 'EMPRESA', tipoDoc: 'NIT', documento: '999000001', dv: '2' } as const;

describe('revisarDocumento', () => {
  it('una cédula sin DV queda lista para enviar', () => {
    expect(revisarDocumento(persona)).toEqual({
      ok: true,
      documento: { tipoDoc: 'CC', documento: '9990000001', dv: null },
    });
  });

  it('quita los puntos de miles y los ceros a la izquierda, y el DV del NIT va como número', () => {
    expect(revisarDocumento({ ...empresa, documento: ' 999.000.001 ' })).toEqual({
      ok: true,
      documento: { tipoDoc: 'NIT', documento: '999000001', dv: 2 },
    });
    expect(revisarDocumento({ ...persona, documento: '0009990000001' })).toMatchObject({
      ok: true,
      documento: { documento: '9990000001' },
    });
  });

  it('un documento vacío, con letras o con guion es un error en su campo', () => {
    expect(revisarDocumento({ ...persona, documento: '' })).toEqual({
      ok: false,
      errores: { documento: 'Escriba el número de documento.' },
    });
    for (const documento of ['12a45', '999000001-2', '0000', '1234567890123456']) {
      expect(revisarDocumento({ ...persona, documento })).toEqual({
        ok: false,
        errores: { documento: 'Debe tener de 1 a 15 dígitos, sin letras ni guiones.' },
      });
    }
  });

  it('el NIT exige un DV de un dígito que corresponda', () => {
    expect(revisarDocumento({ ...empresa, dv: '' })).toMatchObject({
      errores: { dv: 'Falta el DV del NIT.' },
    });
    expect(revisarDocumento({ ...empresa, dv: '12' })).toMatchObject({
      errores: { dv: 'El DV es un solo dígito.' },
    });
    expect(revisarDocumento({ ...empresa, dv: '3' })).toMatchObject({
      errores: { dv: 'El DV no corresponde al NIT: revise el número o el DV.' },
    });
  });

  it('con otro documento el DV escrito se ignora', () => {
    expect(revisarDocumento({ ...persona, dv: '7' })).toMatchObject({
      ok: true,
      documento: { dv: null },
    });
  });

  it('una empresa solo con NIT', () => {
    expect(revisarDocumento({ ...empresa, tipoDoc: 'CC', dv: '' })).toMatchObject({
      ok: false,
      errores: { documento: 'Una empresa se identifica con NIT.' },
    });
  });
});

describe('revisarRegistro', () => {
  const registro = {
    ...empresa,
    nombre: '  Ofi \t Prueba  ',
    correo: ' Compras@Example.COM ',
    autorizaDatos: true,
  };

  it('arma el cuerpo con el nombre como lo deja la API, el correo en minúsculas y la versión', () => {
    expect(revisarRegistro(registro)).toEqual({
      ok: true,
      registro: {
        tipo: 'EMPRESA',
        tipoDoc: 'NIT',
        documento: '999000001',
        dv: 2,
        nombre: 'Ofi Prueba',
        correo: 'compras@example.com',
        autorizaDatos: true,
        versionAutorizacion: VERSION_HABEAS_DATA,
      },
    });
  });

  it('junta todos los errores, también los del documento', () => {
    expect(
      revisarRegistro({
        ...registro,
        dv: '',
        nombre: ' ',
        correo: 'sin-arroba',
        autorizaDatos: false,
      }),
    ).toEqual({
      ok: false,
      errores: {
        dv: 'Falta el DV del NIT.',
        nombre: 'Escriba el nombre o la razón social.',
        correo: 'El correo no es válido.',
        autorizaDatos: 'Debe autorizar el tratamiento de sus datos.',
      },
    });
  });

  it('rechaza un nombre muy largo o con caracteres invisibles, y un correo vacío', () => {
    expect(revisarRegistro({ ...registro, nombre: 'a'.repeat(201) })).toMatchObject({
      errores: { nombre: 'Debe tener como máximo 200 caracteres.' },
    });
    // Los mismos que rechaza la API (`tieneInvisibles`): formato, relleno Hangul y braille en blanco.
    for (const nombre of ['Ofi\u202ePrueba', 'Ofi\u3164Prueba', 'Ofi\u2800Prueba']) {
      expect(revisarRegistro({ ...registro, nombre })).toMatchObject({
        errores: { nombre: 'Tiene caracteres invisibles; escríbalo de nuevo.' },
      });
    }
    expect(revisarRegistro({ ...registro, correo: '  ' })).toMatchObject({
      errores: { correo: 'Escriba su correo.' },
    });
  });
});

describe('código del correo', () => {
  it('acepta 6 dígitos, también pegados con espacios o guion', () => {
    expect(esCodigoValido(normalizarCodigo('123 456'))).toBe(true);
    expect(esCodigoValido(normalizarCodigo('123-456'))).toBe(true);
    expect(esCodigoValido('12345')).toBe(false);
    expect(esCodigoValido('12345a')).toBe(false);
    expect(esCodigoValido('1234567')).toBe(false);
  });
});

describe('erroresDeDetalles', () => {
  it('pone en su campo los errores de la API y descarta los desconocidos', () => {
    expect(
      erroresDeDetalles([
        { campo: 'dv', mensaje: 'El DV no corresponde al NIT.' },
        { campo: 'turnstile', mensaje: 'Requerido' },
        { campo: 'dv', mensaje: 'Otro' },
      ]),
    ).toEqual({ dv: 'El DV no corresponde al NIT.' });
  });

  it('el error del tipo de documento va en el campo del documento', () => {
    expect(
      erroresDeDetalles([{ campo: 'tipoDoc', mensaje: 'Una empresa se identifica con NIT.' }]),
    ).toEqual({ documento: 'Una empresa se identifica con NIT.' });
  });
});

describe('separarNitConDv', () => {
  it('separa un NIT pegado con su DV, con o sin puntos', () => {
    expect(separarNitConDv('999.000.001-2')).toEqual({ documento: '999000001', dv: '2' });
    expect(separarNitConDv(' 999000001 - 2 ')).toEqual({ documento: '999000001', dv: '2' });
  });

  it('no toca lo que no tiene esa forma', () => {
    for (const texto of ['999000001', '999000001-', '999000001-12', 'abc-1', '-2']) {
      expect(separarNitConDv(texto), texto).toBeNull();
    }
  });
});
