import {
  calcularDvNit,
  esCorreoValido,
  LARGO_MAXIMO_CORREO,
  MAX_CONTRASENA_CLIENTE,
  MIN_CONTRASENA_CLIENTE,
  normalizarCorreo,
  normalizarDocumento,
  tieneInvisibles,
} from '@interoffice/shared';
import type { DetalleError } from './api';

/**
 * Reglas de la identificación del cliente en la web (tarea 6.1, context/08, ADR-010). La API
 * vuelve a revisarlo todo: esto solo evita un envío que ella rechazaría y pone el error en su
 * campo. Los mensajes son los mismos de la API (`clientes.esquemas.ts`).
 */

export type TipoCliente = 'PERSONA_NATURAL' | 'EMPRESA';
export type TipoDocumento = 'CC' | 'CE' | 'NIT';

export const NOMBRES_TIPO: Record<TipoCliente, string> = {
  PERSONA_NATURAL: 'Persona natural',
  EMPRESA: 'Empresa',
};

/** La ayuda de una contraseña nueva: al crearla, al registrarse y al cambiarla con el enlace. */
export const AYUDA_CONTRASENA_NUEVA = `Al menos ${MIN_CONTRASENA_CLIENTE} caracteres. Una frase de varias palabras es fácil de recordar y difícil de adivinar; no use su nombre, su documento ni el nombre de la empresa.`;

/** Adónde va quien ya tiene sesión con su lista. */
export const RUTA_ASESOR = '/asesor';

export const NOMBRES_DOCUMENTO: Record<TipoDocumento, string> = {
  CC: 'Cédula de ciudadanía',
  CE: 'Cédula de extranjería',
  NIT: 'NIT',
};

/** Una empresa se identifica con NIT (context/12 B12); una persona, con cédula o NIT. */
export const DOCUMENTOS_POR_TIPO: Record<TipoCliente, readonly TipoDocumento[]> = {
  PERSONA_NATURAL: ['CC', 'CE', 'NIT'],
  EMPRESA: ['NIT'],
};

/** Igual que la API (`texto(200)` del nombre). */
export const LARGO_MAXIMO_NOMBRE = 200;

export interface DatosDocumento {
  tipo: TipoCliente;
  tipoDoc: TipoDocumento;
  documento: string;
  /** Lo escrito en el campo del DV (solo NIT). */
  dv: string;
}

/** La contraseña nueva y su repetición, como se escribieron. */
export interface DatosContrasenaNueva {
  contrasena: string;
  confirmacion: string;
}

export interface DatosRegistro extends DatosDocumento, DatosContrasenaNueva {
  nombre: string;
  correo: string;
  autorizaDatos: boolean;
  /** La casilla aparte y opcional del seguimiento comercial. */
  aceptaSeguimiento: boolean;
}

export type Errores = Partial<
  Record<
    'documento' | 'dv' | 'nombre' | 'correo' | 'contrasena' | 'confirmacion' | 'autorizaDatos',
    string
  >
>;

/** El cuerpo de `POST identificar`, sin el token de Turnstile. */
export interface Documento {
  tipoDoc: TipoDocumento;
  documento: string;
  dv: number | null;
}

/** Como la API (`texto` de `comun/esquemas.ts`): espacios colapsados y recortado. */
export function normalizarNombre(texto: string): string {
  return texto.replace(/\s+/g, ' ').trim();
}

/**
 * Un NIT pegado con su DV ("900.123.456-7"): devuelve el número y el DV por separado, o `null`
 * si no tiene esa forma.
 */
export function separarNitConDv(texto: string): { documento: string; dv: string } | null {
  const partes = /^\s*([\d.\s]+?)\s*-\s*(\d)\s*$/.exec(texto);
  if (!partes?.[1] || !partes[2]) return null;
  return { documento: partes[1].replace(/[.\s]/g, ''), dv: partes[2] };
}

/**
 * Revisa el documento y el DV. Devuelve el documento listo para enviar (sin separadores ni
 * ceros a la izquierda) o los errores por campo.
 */
export function revisarDocumento(
  datos: DatosDocumento,
): { ok: true; documento: Documento } | { ok: false; errores: Errores } {
  const errores: Errores = {};
  const documento = normalizarDocumento(datos.documento);
  if (!documento) {
    errores.documento = datos.documento.trim()
      ? 'Debe tener de 1 a 15 dígitos, sin letras ni guiones.'
      : 'Escriba el número de documento.';
  }
  if (!DOCUMENTOS_POR_TIPO[datos.tipo].includes(datos.tipoDoc)) {
    errores.documento = 'Una empresa se identifica con NIT.';
  }
  let dv: number | null = null;
  if (datos.tipoDoc === 'NIT') {
    const escrito = datos.dv.trim();
    if (!/^\d$/.test(escrito)) {
      errores.dv = escrito ? 'El DV es un solo dígito.' : 'Falta el DV del NIT.';
    } else {
      dv = Number(escrito);
      if (documento && calcularDvNit(documento) !== dv) {
        errores.dv = 'El DV no corresponde al NIT: revise el número o el DV.';
      }
    }
  }
  if (!documento || Object.keys(errores).length > 0) return { ok: false, errores };
  return { ok: true, documento: { tipoDoc: datos.tipoDoc, documento, dv } };
}

/** Largo como lo cuenta la API: en puntos de código (un emoji cuenta uno). */
function largo(texto: string): number {
  return [...texto].length;
}

/**
 * Revisa la contraseña que se escribe para entrar: solo que no esté vacía ni pase del máximo. Si
 * es la correcta lo dice la API.
 */
export function revisarContrasena(contrasena: string): Errores {
  if (!contrasena) return { contrasena: 'Escriba su contraseña.' };
  if (largo(contrasena) > MAX_CONTRASENA_CLIENTE) {
    return { contrasena: 'El documento o la contraseña no son correctos.' };
  }
  return {};
}

/**
 * Revisa una contraseña nueva (al crearla o al registrarse): el largo y que la repetición sea
 * igual. Que no sea fácil de adivinar ni esté filtrada lo revisa la API (ADR-036).
 */
export function revisarContrasenaNueva(datos: DatosContrasenaNueva): Errores {
  const errores: Errores = {};
  const n = largo(datos.contrasena);
  if (n === 0) errores.contrasena = 'Escriba una contraseña.';
  else if (n < MIN_CONTRASENA_CLIENTE) {
    errores.contrasena = `Debe tener al menos ${MIN_CONTRASENA_CLIENTE} caracteres.`;
  } else if (n > MAX_CONTRASENA_CLIENTE) {
    errores.contrasena = `Debe tener como máximo ${MAX_CONTRASENA_CLIENTE} caracteres.`;
  }
  if (!datos.confirmacion) errores.confirmacion = 'Escriba otra vez la contraseña.';
  else if (datos.confirmacion !== datos.contrasena) {
    errores.confirmacion = 'No coincide con la contraseña.';
  }
  return errores;
}

/** El cuerpo de `POST registro`, sin el token de Turnstile. */
export interface Registro extends Documento {
  tipo: TipoCliente;
  nombre: string;
  correo: string;
  contrasena: string;
  autorizaDatos: true;
  /** Versión del texto que vio la persona: la API la compara con la suya (docs/03 §28). */
  versionAutorizacion: string;
  aceptaSeguimiento: boolean;
  /** Va solo si aceptó el seguimiento: la versión del texto de esa casilla. */
  versionSeguimiento?: string;
}

/** Revisa todo el registro: documento, nombre, correo, contraseña y la autorización de datos. */
export function revisarRegistro(
  datos: DatosRegistro,
  /** Las versiones de los textos que la web mostró; `null` si no cargaron. */
  versiones: { autorizacion: string; seguimiento: string } | null,
): { ok: true; registro: Registro } | { ok: false; errores: Errores } {
  const documento = revisarDocumento(datos);
  const errores: Errores = documento.ok ? {} : { ...documento.errores };

  const nombre = normalizarNombre(datos.nombre);
  if (!nombre) errores.nombre = 'Escriba el nombre o la razón social.';
  else if (nombre.length > LARGO_MAXIMO_NOMBRE) {
    errores.nombre = `Debe tener como máximo ${LARGO_MAXIMO_NOMBRE} caracteres.`;
  } else if (tieneInvisibles(nombre)) {
    errores.nombre = 'Tiene caracteres invisibles; escríbalo de nuevo.';
  }

  const correo = normalizarCorreo(datos.correo);
  if (!correo) errores.correo = 'Escriba su correo.';
  else if (correo.length > LARGO_MAXIMO_CORREO || !esCorreoValido(correo)) {
    errores.correo = 'El correo no es válido.';
  }

  Object.assign(errores, revisarContrasenaNueva(datos));

  if (!datos.autorizaDatos) errores.autorizaDatos = 'Debe autorizar el tratamiento de sus datos.';
  else if (!versiones) {
    errores.autorizaDatos = 'Espere a que cargue el texto de la autorización y léalo.';
  }

  if (!documento.ok || !versiones || Object.keys(errores).length > 0) return { ok: false, errores };
  return {
    ok: true,
    registro: {
      ...documento.documento,
      tipo: datos.tipo,
      nombre,
      correo,
      contrasena: datos.contrasena,
      autorizaDatos: true,
      versionAutorizacion: versiones.autorizacion,
      aceptaSeguimiento: datos.aceptaSeguimiento,
      ...(datos.aceptaSeguimiento ? { versionSeguimiento: versiones.seguimiento } : {}),
    },
  };
}

const CAMPOS: readonly (keyof Errores)[] = [
  'documento',
  'dv',
  'nombre',
  'correo',
  'contrasena',
  'confirmacion',
  'autorizaDatos',
];

/** Campos de la API que la web muestra en otro: el tipo de documento no es un campo de texto. */
const CAMPO_EN_LA_WEB: Readonly<Record<string, keyof Errores>> = { tipoDoc: 'documento' };

/** Los errores por campo que devolvió la API (400 con `detalles`). */
export function erroresDeDetalles(detalles: readonly DetalleError[]): Errores {
  const errores: Errores = {};
  for (const { campo, mensaje } of detalles) {
    const nombre = CAMPO_EN_LA_WEB[campo] ?? CAMPOS.find((conocido) => conocido === campo);
    if (nombre && !errores[nombre]) errores[nombre] = mensaje;
  }
  return errores;
}
