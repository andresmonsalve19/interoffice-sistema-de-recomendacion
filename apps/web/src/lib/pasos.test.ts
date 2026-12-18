import type { EstadoIdentificacion, SesionCliente } from '@interoffice/shared';
import { describe, expect, it } from 'vitest';
import { ErrorApi, MENSAJE_DESCONOCIDO } from './api';
import {
  accionAnteError,
  type Envio,
  pasoInicial,
  pasoSiguiente,
  pasoTrasRecuperar,
} from './pasos';

const error = (codigo: string, estado = 400, detalles: ErrorApi['detalles'] = []) =>
  new ErrorApi(estado, codigo, `mensaje de ${codigo}`, detalles);

describe('pasoInicial', () => {
  it('con sesión entra y sin sesión pide el documento', () => {
    expect(
      pasoInicial({
        estado: 'ACCESO',
        nombre: 'Ana',
        huella: 'h',
        etiqueta: 'e',
        autorizacionPendiente: false,
      }),
    ).toEqual({
      tipo: 'entrar',
    });
    expect(pasoInicial({ estado: 'SIN_SESION' })).toEqual({
      tipo: 'ir',
      paso: { tipo: 'identificar' },
      aviso: null,
    });
  });

  it('un estado desconocido es un error, no un paso', () => {
    // Una web abierta desde antes de la 0.12 pudo guardar el estado del código por correo.
    expect(pasoInicial({ estado: 'CODIGO_PENDIENTE' } as unknown as SesionCliente)).toEqual({
      tipo: 'mensaje',
      mensaje: { texto: MENSAJE_DESCONOCIDO, tono: 'error' },
    });
  });
});

describe('pasoSiguiente', () => {
  it('ACCESO entra', () => {
    expect(pasoSiguiente({ estado: 'ACCESO' })).toEqual({ tipo: 'entrar' });
  });

  it('CONTRASENA la pide', () => {
    expect(pasoSiguiente({ estado: 'CONTRASENA' })).toEqual({
      tipo: 'ir',
      paso: { tipo: 'contrasena' },
      aviso: null,
    });
  });

  it('CREAR_CONTRASENA la hace crear y lleva el correo enmascarado', () => {
    expect(pasoSiguiente({ estado: 'CREAR_CONTRASENA', correo: 'c***@ejemplo.co' })).toEqual({
      tipo: 'ir',
      paso: { tipo: 'crear', correo: 'c***@ejemplo.co' },
      aviso: null,
    });
  });

  it('NO_REGISTRADO lleva al registro, que dice por sí mismo que no encontró el documento', () => {
    expect(pasoSiguiente({ estado: 'NO_REGISTRADO' })).toEqual({
      tipo: 'ir',
      paso: { tipo: 'registro', origen: 'no_encontrado' },
      aviso: null,
    });
  });

  it('un estado desconocido no manda al registro', () => {
    const raro = { estado: 'CODIGO_ENVIADO' } as unknown as EstadoIdentificacion;
    expect(pasoSiguiente(raro)).toMatchObject({ tipo: 'mensaje' });
  });
});

describe('accionAnteError', () => {
  it('ya_registrado en el registro vuelve al documento', () => {
    expect(accionAnteError(error('ya_registrado', 409), 'registro')).toEqual({
      tipo: 'ir',
      paso: { tipo: 'identificar' },
      aviso: { texto: 'mensaje de ya_registrado', tono: 'info' },
    });
  });

  it('contraseña equivocada: la marca y la borra', () => {
    expect(accionAnteError(error('contrasena_incorrecta', 401), 'contrasena')).toEqual({
      tipo: 'campos',
      errores: { contrasena: 'mensaje de contrasena_incorrecta' },
      borrarContrasena: true,
    });
  });

  it('sin_contrasena al entrar vuelve al documento para crearla', () => {
    expect(accionAnteError(error('sin_contrasena', 409), 'contrasena')).toMatchObject({
      tipo: 'ir',
      paso: { tipo: 'identificar' },
      aviso: { tono: 'info' },
    });
  });

  it('ya_tiene_contrasena al crearla la pide', () => {
    expect(accionAnteError(error('ya_tiene_contrasena', 409), 'crear')).toEqual({
      tipo: 'ir',
      paso: { tipo: 'contrasena' },
      aviso: { texto: 'mensaje de ya_tiene_contrasena', tono: 'info' },
    });
  });

  it.each<Envio>(['contrasena', 'crear'])('no_registrado al %s vuelve al documento', (envio) => {
    expect(accionAnteError(error('no_registrado', 404), envio)).toMatchObject({
      tipo: 'ir',
      paso: { tipo: 'identificar' },
      aviso: { tono: 'error' },
    });
  });

  it.each<[string, Envio]>([
    ['contrasena_adivinable', 'crear'],
    ['contrasena_filtrada', 'crear'],
    ['contrasena_adivinable', 'registro'],
    ['contrasena_filtrada', 'registro'],
  ])('%s al %s marca la contraseña', (codigo, envio) => {
    expect(accionAnteError(error(codigo), envio)).toEqual({
      tipo: 'campos',
      errores: { contrasena: `mensaje de ${codigo}` },
      borrarContrasena: true,
    });
  });

  it('un 400 con detalles conocidos los pone en sus campos', () => {
    const conDetalles = error('validacion', 400, [
      { campo: 'correo', mensaje: 'El correo no es válido.' },
      { campo: 'contrasena', mensaje: 'Debe tener al menos 8 caracteres.' },
    ]);
    expect(accionAnteError(conDetalles, 'registro')).toEqual({
      tipo: 'campos',
      errores: {
        correo: 'El correo no es válido.',
        contrasena: 'Debe tener al menos 8 caracteres.',
      },
      borrarContrasena: false,
    });
  });

  it('los demás (429, 503, 403, detalles desconocidos) muestran el mensaje de la API', () => {
    for (const e of [
      error('demasiados_intentos', 429),
      error('no_disponible', 503),
      error('turnstile_invalido', 403),
      error('cuenta_inactiva', 403),
      error('validacion', 400, [{ campo: 'turnstile', mensaje: 'Requerido' }]),
      // Un código que solo vale en otro paso tampoco cambia de paso.
      error('ya_registrado', 409),
      error('ya_tiene_contrasena', 409),
      error('contrasena_incorrecta', 401),
    ]) {
      expect(accionAnteError(e, 'identificar')).toEqual({
        tipo: 'mensaje',
        mensaje: { texto: e.message, tono: 'error' },
      });
    }
    expect(accionAnteError(new Error('x'), 'contrasena')).toMatchObject({
      mensaje: { texto: MENSAJE_DESCONOCIDO },
    });
  });

  it('con los intentos de la contraseña agotados, también la borra', () => {
    const agotados = error('demasiados_intentos', 429);
    expect(accionAnteError(agotados, 'contrasena')).toEqual({
      tipo: 'mensaje',
      mensaje: { texto: agotados.message, tono: 'error' },
      borrarContrasena: true,
    });
  });
});

describe('recuperar la contraseña (ADR-038)', () => {
  it('tras pedir el enlace dice que va en camino, sin decir si el documento existe', () => {
    expect(pasoTrasRecuperar()).toEqual({
      tipo: 'ir',
      paso: { tipo: 'enlaceEnviado' },
      aviso: null,
    });
  });

  it('un tope o un error del documento se muestran en el formulario', () => {
    const tope = error('demasiados_intentos', 429);
    expect(accionAnteError(tope, 'recuperar')).toEqual({
      tipo: 'mensaje',
      mensaje: { texto: tope.message, tono: 'error' },
    });
    const conDetalles = error('entrada_invalida', 400, [
      { campo: 'documento', mensaje: 'Escriba solo números.' },
    ]);
    expect(accionAnteError(conDetalles, 'recuperar')).toEqual({
      tipo: 'campos',
      errores: { documento: 'Escriba solo números.' },
      borrarContrasena: false,
    });
  });
});
