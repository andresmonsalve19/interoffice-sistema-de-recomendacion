import type { EstadoIdentificacion, SesionCliente } from '@interoffice/shared';
import { ErrorApi, esError, MENSAJE_DESCONOCIDO, mensajeDe } from './api';
import { type Errores, erroresDeDetalles } from './identificacion';

/**
 * Qué hace la pantalla de entrada con cada respuesta de la API (tarea 6.1; contraseña, ADR-036).
 * Son funciones puras para probar cada caso sin navegador: el componente (`app/acceso.tsx`) solo
 * aplica lo que devuelven.
 */

export type Paso =
  | { tipo: 'cargando' }
  | { tipo: 'identificar' }
  /** El cliente ya tiene contraseña: la escribe. */
  | { tipo: 'contrasena' }
  /** Primera vez (o el admin la borró): la crea. `correo`, el registrado y enmascarado. */
  | { tipo: 'crear'; correo: string }
  /**
   * Registro: `nuevo` si la persona eligió «Crear una cuenta» (escribe su documento ahí);
   * `no_encontrado` si escribió un documento que no está.
   */
  | { tipo: 'registro'; origen: 'nuevo' | 'no_encontrado' }
  /** Pide el enlace para crear una contraseña nueva (ADR-038). */
  | { tipo: 'recuperar' }
  /** El enlace va en camino, si el documento tiene cuenta (no se dice si la tiene). */
  | { tipo: 'enlaceEnviado' };

export type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };

export type Accion =
  /** Hay sesión con la lista: al asesor. */
  | { tipo: 'entrar' }
  /** Otro paso, con un aviso opcional. */
  | { tipo: 'ir'; paso: Paso; aviso: Mensaje | null }
  /** Errores por campo; el foco va al primero. `borrarContrasena`: vacía las contraseñas. */
  | { tipo: 'campos'; errores: Errores; borrarContrasena: boolean }
  /** Un mensaje sobre el formulario, sin cambiar de paso; `borrarContrasena` como en `campos`. */
  | { tipo: 'mensaje'; mensaje: Mensaje; borrarContrasena?: boolean };

/** Qué envió la persona: algunos códigos de error solo tienen sentido en un paso. */
export type Envio = 'identificar' | 'contrasena' | 'crear' | 'registro' | 'recuperar';

const ERROR_GENERICO: Accion = {
  tipo: 'mensaje',
  mensaje: { texto: MENSAJE_DESCONOCIDO, tono: 'error' },
};

/** Errores de la API que son de la contraseña nueva (fácil de adivinar o filtrada). */
const CONTRASENA_DEBIL = ['contrasena_adivinable', 'contrasena_filtrada'] as const;

/** El paso al abrir la página, según la sesión que ya hay. */
export function pasoInicial(sesion: SesionCliente): Accion {
  switch (sesion.estado) {
    case 'ACCESO':
      return { tipo: 'entrar' };
    case 'SIN_SESION':
      return { tipo: 'ir', paso: { tipo: 'identificar' }, aviso: null };
    default:
      return desconocido(sesion);
  }
}

/** Lo que sigue tras escribir el documento, entrar, crear la contraseña o registrarse. */
export function pasoSiguiente(estado: EstadoIdentificacion): Accion {
  switch (estado.estado) {
    case 'ACCESO':
      return { tipo: 'entrar' };
    case 'CONTRASENA':
      return { tipo: 'ir', paso: { tipo: 'contrasena' }, aviso: null };
    case 'CREAR_CONTRASENA':
      return { tipo: 'ir', paso: { tipo: 'crear', correo: estado.correo }, aviso: null };
    case 'NO_REGISTRADO':
      // El formulario de registro ya dice que no encontramos el documento (diseño aprobado).
      return { tipo: 'ir', paso: { tipo: 'registro', origen: 'no_encontrado' }, aviso: null };
    default:
      return desconocido(estado);
  }
}

/**
 * Tras pedir el enlace: la API responde igual esté o no el documento (ADR-038), así que la web
 * tampoco distingue. Las contraseñas escritas no siguen.
 */
export function pasoTrasRecuperar(): Accion {
  return { tipo: 'ir', paso: { tipo: 'enlaceEnviado' }, aviso: null };
}

/**
 * Un estado que esta versión de la web no conoce (una API más nueva o un proxy que respondió
 * otra cosa): un error genérico, nunca el registro (que terminaría en un 409).
 */
function desconocido(_estado: never): Accion {
  return ERROR_GENERICO;
}

/** Vuelve al documento con un aviso: lo que se esperaba cambió entre un paso y otro. */
function volverAlDocumento(error: ErrorApi, tono: Mensaje['tono']): Accion {
  return { tipo: 'ir', paso: { tipo: 'identificar' }, aviso: { texto: error.message, tono } };
}

/** Qué mostrar ante un error de la API, según lo que se envió. */
export function accionAnteError(error: unknown, envio: Envio): Accion {
  if (envio === 'registro' && esError(error, 'ya_registrado')) {
    // Otra pestaña o persona lo registró mientras tanto: basta escribir el documento otra vez.
    return volverAlDocumento(error, 'info');
  }
  if (envio === 'contrasena' && esError(error, 'contrasena_incorrecta')) {
    return { tipo: 'campos', errores: { contrasena: error.message }, borrarContrasena: true };
  }
  if (envio === 'contrasena' && esError(error, 'sin_contrasena')) {
    // El admin la borró mientras tanto: con el documento otra vez llega a crearla.
    return volverAlDocumento(error, 'info');
  }
  if (envio === 'crear' && esError(error, 'ya_tiene_contrasena')) {
    // Otra pestaña la creó mientras tanto: ahora se escribe.
    return {
      tipo: 'ir',
      paso: { tipo: 'contrasena' },
      aviso: { texto: error.message, tono: 'info' },
    };
  }
  if ((envio === 'contrasena' || envio === 'crear') && esError(error, 'no_registrado')) {
    return volverAlDocumento(error, 'error');
  }
  if (
    (envio === 'crear' || envio === 'registro') &&
    CONTRASENA_DEBIL.some((codigo) => esError(error, codigo))
  ) {
    return {
      tipo: 'campos',
      errores: { contrasena: (error as ErrorApi).message },
      borrarContrasena: true,
    };
  }
  if (error instanceof ErrorApi && error.detalles.length > 0) {
    const errores = erroresDeDetalles(error.detalles);
    if (Object.keys(errores).length > 0)
      return { tipo: 'campos', errores, borrarContrasena: false };
  }
  // Con los intentos agotados, la contraseña escrita no sirve: el campo queda vacío.
  const agotados = envio === 'contrasena' && error instanceof ErrorApi && error.estado === 429;
  return {
    tipo: 'mensaje',
    mensaje: { texto: mensajeDe(error), tono: 'error' },
    ...(agotados ? { borrarContrasena: true } : {}),
  };
}
