import { VERSION_HABEAS_DATA } from '@interoffice/shared';

/**
 * Texto de la autorización de tratamiento de datos (Ley 1581 de 2012) que acepta quien se
 * registra. **Es un borrador** (context/12 B5): lo debe revisar Interoffice o su asesor legal.
 * Al cambiarlo, cambia también `VERSION_HABEAS_DATA` en `@interoffice/shared`, que la API guarda
 * con el registro; esta prueba de igualdad lo recuerda (`textos.test.ts`).
 */
export const AUTORIZACION_DATOS = {
  version: VERSION_HABEAS_DATA,
  texto:
    'Autorizo a Comercializadora Interoffice S.A.S. a tratar mis datos personales (tipo y número de documento, nombre o razón social y correo) para identificarme, mostrarme los precios que me corresponden y enviarme las cotizaciones que pida, conforme a la Ley 1581 de 2012.',
} as const;
