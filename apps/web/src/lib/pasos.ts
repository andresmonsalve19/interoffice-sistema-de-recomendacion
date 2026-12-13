import type { EstadoIdentificacion, SesionCliente } from '@interoffice/shared';
import { ErrorApi, esError, MENSAJE_DESCONOCIDO, mensajeDe } from './api';
import { type Errores, erroresDeDetalles } from './identificacion';

/**
 * Qué hace la pantalla de identificación con cada respuesta de la API (tarea 6.1). Son
 * funciones puras para probar cada caso sin navegador: el componente (`app/acceso.tsx`) solo
 * aplica lo que devuelven.
 */

export type Paso =
  | { tipo: 'cargando' }
  | { tipo: 'identificar' }
  | { tipo: 'registro' }
  /** `correo` enmascarado; `null` si se recargó la página con el código pendiente. */
  | { tipo: 'codigo'; correo: string | null };

export type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };

export type Accion =
  /** Hay sesión con la lista: al asesor. */
  | { tipo: 'entrar' }
  /** Otro paso, con un aviso opcional. `codigoNuevo`: arranca la espera para pedir otro. */
  | { tipo: 'ir'; paso: Paso; aviso: Mensaje | null; codigoNuevo: boolean }
  /** Errores por campo; el foco va al primero. `borrarCodigo`: vacía el campo del código. */
  | { tipo: 'campos'; errores: Errores; borrarCodigo: boolean }
  /** Un mensaje sobre el formulario, sin cambiar de paso. */
  | { tipo: 'mensaje'; mensaje: Mensaje };

/** Qué envió la persona: algunos códigos de error solo tienen sentido en un paso. */
export type Envio = 'identificar' | 'registro' | 'codigo' | 'reenvio';

const ERROR_GENERICO: Accion = {
  tipo: 'mensaje',
  mensaje: { texto: MENSAJE_DESCONOCIDO, tono: 'error' },
};

/** El paso al abrir la página, según la sesión que ya hay. */
export function pasoInicial(sesion: SesionCliente): Accion {
  switch (sesion.estado) {
    case 'ACCESO':
      return { tipo: 'entrar' };
    case 'CODIGO_PENDIENTE':
      return {
        tipo: 'ir',
        paso: { tipo: 'codigo', correo: null },
        aviso: null,
        codigoNuevo: false,
      };
    case 'SIN_SESION':
      return { tipo: 'ir', paso: { tipo: 'identificar' }, aviso: null, codigoNuevo: false };
    default:
      return desconocido(sesion);
  }
}

/** Lo que sigue tras identificarse, registrarse, verificar el código o pedir otro. */
export function pasoSiguiente(estado: EstadoIdentificacion, envio: Envio): Accion {
  switch (estado.estado) {
    case 'ACCESO':
      return { tipo: 'entrar' };
    case 'CODIGO_ENVIADO':
      return {
        tipo: 'ir',
        paso: { tipo: 'codigo', correo: estado.correo },
        aviso:
          envio === 'reenvio'
            ? { texto: `Le enviamos un código nuevo a ${estado.correo}.`, tono: 'exito' }
            : null,
        codigoNuevo: true,
      };
    case 'NO_REGISTRADO':
      return {
        tipo: 'ir',
        paso: { tipo: 'registro' },
        aviso: {
          texto: 'No encontramos ese documento. Regístrese para ver sus precios.',
          tono: 'info',
        },
        codigoNuevo: false,
      };
    default:
      return desconocido(estado);
  }
}

/**
 * Un estado que esta versión de la web no conoce (una API más nueva o un proxy que respondió
 * otra cosa): un error genérico, nunca el registro (que terminaría en un 409).
 */
function desconocido(_estado: never): Accion {
  return ERROR_GENERICO;
}

/** Qué mostrar ante un error de la API, según lo que se envió. */
export function accionAnteError(error: unknown, envio: Envio): Accion {
  if (envio === 'registro' && esError(error, 'ya_registrado')) {
    // Otra pestaña o persona lo registró mientras tanto: basta identificarse.
    return {
      tipo: 'ir',
      paso: { tipo: 'identificar' },
      aviso: { texto: error.message, tono: 'info' },
      codigoNuevo: false,
    };
  }
  if ((envio === 'codigo' || envio === 'reenvio') && esError(error, 'sin_codigo_pendiente')) {
    return {
      tipo: 'ir',
      paso: { tipo: 'identificar' },
      aviso: { texto: error.message, tono: 'error' },
      codigoNuevo: false,
    };
  }
  if (
    envio === 'codigo' &&
    (esError(error, 'codigo_incorrecto') || esError(error, 'codigo_vencido'))
  ) {
    return { tipo: 'campos', errores: { codigo: error.message }, borrarCodigo: true };
  }
  if (error instanceof ErrorApi && error.detalles.length > 0) {
    const errores = erroresDeDetalles(error.detalles);
    if (Object.keys(errores).length > 0) return { tipo: 'campos', errores, borrarCodigo: false };
  }
  return { tipo: 'mensaje', mensaje: { texto: mensajeDe(error), tono: 'error' } };
}
