import type { EstadoIdentificacion, SesionCliente } from '@interoffice/shared';
import { describe, expect, it } from 'vitest';
import { ErrorApi, MENSAJE_DESCONOCIDO } from './api';
import { accionAnteError, type Envio, pasoInicial, pasoSiguiente } from './pasos';

const error = (codigo: string, estado = 400, detalles: ErrorApi['detalles'] = []) =>
  new ErrorApi(estado, codigo, `mensaje de ${codigo}`, detalles);

describe('pasoInicial', () => {
  it('con sesión entra, con código pendiente lo pide y sin sesión identifica', () => {
    expect(pasoInicial({ estado: 'ACCESO', nombre: null, huella: 'h', etiqueta: null })).toEqual({
      tipo: 'entrar',
    });
    expect(pasoInicial({ estado: 'CODIGO_PENDIENTE' })).toMatchObject({
      tipo: 'ir',
      paso: { tipo: 'codigo', correo: null },
      codigoNuevo: false,
    });
    expect(pasoInicial({ estado: 'SIN_SESION' })).toMatchObject({
      paso: { tipo: 'identificar' },
    });
  });

  it('un estado desconocido es un error, no un paso', () => {
    expect(pasoInicial({ estado: 'OTRO' } as unknown as SesionCliente)).toEqual({
      tipo: 'mensaje',
      mensaje: { texto: MENSAJE_DESCONOCIDO, tono: 'error' },
    });
  });
});

describe('pasoSiguiente', () => {
  it('ACCESO entra', () => {
    expect(pasoSiguiente({ estado: 'ACCESO' }, 'identificar')).toEqual({ tipo: 'entrar' });
  });

  it('CODIGO_ENVIADO pide el código y arranca la espera; al reenviar avisa', () => {
    const estado = { estado: 'CODIGO_ENVIADO', correo: 'c***@e***.co' } as const;
    expect(pasoSiguiente(estado, 'identificar')).toEqual({
      tipo: 'ir',
      paso: { tipo: 'codigo', correo: 'c***@e***.co' },
      aviso: null,
      codigoNuevo: true,
    });
    expect(pasoSiguiente(estado, 'reenvio')).toMatchObject({
      aviso: { texto: 'Le enviamos un código nuevo a c***@e***.co.', tono: 'exito' },
      codigoNuevo: true,
    });
  });

  it('NO_REGISTRADO lleva al registro, que dice por sí mismo que no encontró el documento', () => {
    expect(pasoSiguiente({ estado: 'NO_REGISTRADO' }, 'identificar')).toMatchObject({
      tipo: 'ir',
      paso: { tipo: 'registro' },
      aviso: null,
    });
  });

  it('un estado desconocido no manda al registro', () => {
    const raro = { estado: 'NUEVO' } as unknown as EstadoIdentificacion;
    expect(pasoSiguiente(raro, 'identificar')).toMatchObject({ tipo: 'mensaje' });
  });
});

describe('accionAnteError', () => {
  it('ya_registrado en el registro vuelve a identificar', () => {
    expect(accionAnteError(error('ya_registrado', 409), 'registro')).toEqual({
      tipo: 'ir',
      paso: { tipo: 'identificar' },
      aviso: { texto: 'mensaje de ya_registrado', tono: 'info' },
      codigoNuevo: false,
    });
  });

  it.each<Envio>(['codigo', 'reenvio'])(
    'sin_codigo_pendiente al %s vuelve a identificar',
    (envio) => {
      expect(accionAnteError(error('sin_codigo_pendiente', 409), envio)).toMatchObject({
        tipo: 'ir',
        paso: { tipo: 'identificar' },
        aviso: { tono: 'error' },
      });
    },
  );

  it.each(['codigo_incorrecto', 'codigo_vencido'])('%s marca el código y lo borra', (codigo) => {
    expect(accionAnteError(error(codigo), 'codigo')).toEqual({
      tipo: 'campos',
      errores: { codigo: `mensaje de ${codigo}` },
      borrarCodigo: true,
    });
  });

  it('un 400 con detalles conocidos los pone en sus campos', () => {
    const conDetalles = error('validacion', 400, [
      { campo: 'correo', mensaje: 'El correo no es válido.' },
    ]);
    expect(accionAnteError(conDetalles, 'registro')).toEqual({
      tipo: 'campos',
      errores: { correo: 'El correo no es válido.' },
      borrarCodigo: false,
    });
  });

  it('los demás (429, 503, 403, detalles desconocidos) muestran el mensaje de la API', () => {
    for (const e of [
      error('demasiados_intentos', 429),
      error('no_disponible', 503),
      error('turnstile_invalido', 403),
      error('validacion', 400, [{ campo: 'turnstile', mensaje: 'Requerido' }]),
      // Un código que solo vale en otro paso tampoco cambia de paso.
      error('ya_registrado', 409),
    ]) {
      expect(accionAnteError(e, 'identificar')).toEqual({
        tipo: 'mensaje',
        mensaje: { texto: e.message, tono: 'error' },
      });
    }
    expect(accionAnteError(new Error('x'), 'codigo')).toMatchObject({
      mensaje: { texto: MENSAJE_DESCONOCIDO },
    });
  });
});
