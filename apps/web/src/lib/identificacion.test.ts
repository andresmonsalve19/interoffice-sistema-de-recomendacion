import { describe, expect, it } from 'vitest';
import {
  erroresDeDetalles,
  revisarContrasena,
  revisarContrasenaNueva,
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
  const versiones = { autorizacion: '2027-01-05', seguimiento: '2027-01-06' };
  const registro = {
    ...empresa,
    nombre: '  Ofi \t Prueba  ',
    correo: ' Compras@Example.COM ',
    contrasena: 'mesa-verde-lampara-27',
    confirmacion: 'mesa-verde-lampara-27',
    autorizaDatos: true,
    aceptaSeguimiento: false,
  };

  it('arma el cuerpo con el nombre como lo deja la API, el correo en minúsculas y la versión', () => {
    expect(revisarRegistro(registro, versiones)).toEqual({
      ok: true,
      registro: {
        tipo: 'EMPRESA',
        tipoDoc: 'NIT',
        documento: '999000001',
        dv: 2,
        nombre: 'Ofi Prueba',
        correo: 'compras@example.com',
        contrasena: 'mesa-verde-lampara-27',
        autorizaDatos: true,
        versionAutorizacion: '2027-01-05',
        aceptaSeguimiento: false,
      },
    });
  });

  it('el seguimiento comercial va solo si se aceptó, con la versión de su texto', () => {
    expect(revisarRegistro({ ...registro, aceptaSeguimiento: true }, versiones)).toMatchObject({
      registro: { aceptaSeguimiento: true, versionSeguimiento: '2027-01-06' },
    });
  });

  it('sin el texto cargado no se puede aceptar', () => {
    expect(revisarRegistro(registro, null)).toMatchObject({
      ok: false,
      errores: { autorizaDatos: expect.stringMatching(/cargue el texto/) as string },
    });
  });

  it('junta todos los errores, también los del documento', () => {
    expect(
      revisarRegistro(
        {
          ...registro,
          dv: '',
          nombre: ' ',
          correo: 'sin-arroba',
          confirmacion: 'otra-cosa',
          autorizaDatos: false,
        },
        versiones,
      ),
    ).toEqual({
      ok: false,
      errores: {
        dv: 'Falta el DV del NIT.',
        nombre: 'Escriba el nombre o la razón social.',
        correo: 'El correo no es válido.',
        confirmacion: 'No coincide con la contraseña.',
        autorizaDatos: 'Debe autorizar el tratamiento de sus datos.',
      },
    });
  });

  it('rechaza un nombre muy largo o con caracteres invisibles, y un correo vacío', () => {
    expect(revisarRegistro({ ...registro, nombre: 'a'.repeat(201) }, versiones)).toMatchObject({
      errores: { nombre: 'Debe tener como máximo 200 caracteres.' },
    });
    // Los mismos que rechaza la API (`tieneInvisibles`): formato, relleno Hangul y braille en blanco.
    for (const nombre of ['Ofi\u202ePrueba', 'Ofi\u3164Prueba', 'Ofi\u2800Prueba']) {
      expect(revisarRegistro({ ...registro, nombre }, versiones)).toMatchObject({
        errores: { nombre: 'Tiene caracteres invisibles; escríbalo de nuevo.' },
      });
    }
    expect(revisarRegistro({ ...registro, correo: '  ' }, versiones)).toMatchObject({
      errores: { correo: 'Escriba su correo.' },
    });
  });
});

describe('contraseñas', () => {
  it('al entrar basta que no esté vacía', () => {
    expect(revisarContrasena('')).toEqual({ contrasena: 'Escriba su contraseña.' });
    expect(revisarContrasena('x')).toEqual({});
  });

  it('una nueva exige 8 caracteres, contados como la API, y repetirla igual', () => {
    expect(revisarContrasenaNueva({ contrasena: '', confirmacion: '' })).toEqual({
      contrasena: 'Escriba una contraseña.',
      confirmacion: 'Escriba otra vez la contraseña.',
    });
    expect(revisarContrasenaNueva({ contrasena: '1234567', confirmacion: '1234567' })).toEqual({
      contrasena: 'Debe tener al menos 8 caracteres.',
    });
    // 8 emojis son 16 unidades de UTF-16 pero 8 caracteres para la API.
    expect(
      revisarContrasenaNueva({ contrasena: '🪑'.repeat(7), confirmacion: '🪑'.repeat(7) }),
    ).toMatchObject({ contrasena: 'Debe tener al menos 8 caracteres.' });
    expect(
      revisarContrasenaNueva({ contrasena: 'a'.repeat(257), confirmacion: 'a'.repeat(257) }),
    ).toEqual({ contrasena: 'Debe tener como máximo 256 caracteres.' });
    expect(
      revisarContrasenaNueva({ contrasena: 'mesa-verde', confirmacion: 'mesa-verdE' }),
    ).toEqual({ confirmacion: 'No coincide con la contraseña.' });
    expect(
      revisarContrasenaNueva({ contrasena: 'mesa-verde', confirmacion: 'mesa-verde' }),
    ).toEqual({});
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
