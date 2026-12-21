import type { Asesor } from './asesores';

/**
 * «Configuración» del panel (docs/11 etapa 7, ADR-042): lo que devuelve la API y las cuentas de
 * los formularios, sin React (se prueban aparte). El panel no depende de `@interoffice/shared`
 * (su imagen no lo trae): los topes, los textos originales y las palabras de cada correo llegan
 * con la configuración, y la API los vuelve a revisar al guardar.
 */

export type NombreGrupo =
  'empresa' | 'cotizacion' | 'clientes' | 'seguridad' | 'ia' | 'importaciones';

export type IdCorreo =
  | 'contrasena_creada'
  | 'enlace_recuperacion'
  | 'contrasena_cambiada'
  | 'cotizacion'
  | 'alerta_gasto'
  | 'solicitud_asesor';

export type Interruptor = 'evaluador' | 'comentariosOptimizador' | 'memoriaDesdeConversacion';

export type DefinicionAjuste =
  | { tipo: 'numero'; min: number; max: number; original: number }
  | {
      tipo: 'texto';
      max: number;
      original: string | null;
      opcional?: true;
      correo?: true;
      variables?: string[];
    }
  | { tipo: 'interruptor'; original: boolean }
  /** La lista de asesores comerciales: se guarda aparte (`PUT configuracion/asesores`). */
  | { tipo: 'asesores'; max: number; original: Asesor[] };

export type ValorAjuste = string | number | boolean | null;

/** Los textos legales del sitio (ADR-051). */
export type TipoTextoLegal = 'AUTORIZACION' | 'SEGUIMIENTO' | 'POLITICA';
export interface TextoLegal {
  version: string;
  texto: string;
}

export interface DefinicionCorreo {
  nombre: string;
  para: string;
  cuando: string;
  /** Etiqueta y texto original de cada asunto. */
  asuntos: [etiqueta: string, original: string][];
  cuerpo: string;
  /** Clave, descripción y ejemplo de cada palabra entre llaves. */
  variables: [clave: string, descripcion: string, ejemplo: string][];
  requerida: string;
  porque: string;
  adjunto: string | null;
  destinos: {
    /** Quien lo recibe siempre; `null` si solo los que escriba el admin. */
    fijo: string | null;
    /** Por qué no admite más destinatarios; `null` si los admite. */
    bloqueo: string | null;
    ayuda: string;
  };
}

/** A quién más llega un correo (ADR-050). */
export type CampoDestinos = 'para' | 'cc' | 'cco';
export type DestinosCorreo = Record<CampoDestinos, string[]>;

export interface TextoCorreo {
  asuntos: string[];
  cuerpo: string;
}

/** Lo que devuelve `GET /admin-api/configuracion`. */
export interface TodoAjustes {
  grupos: Record<Exclude<NombreGrupo, 'empresa'>, Record<string, ValorAjuste>> & {
    empresa: { asesores: Asesor[]; [campo: string]: ValorAjuste | Asesor[] };
  };
  correos: Record<IdCorreo, { texto: TextoCorreo; editado: boolean; destinos: DestinosCorreo }>;
  textosLegales: Record<TipoTextoLegal, TextoLegal>;
  definiciones: {
    grupos: Record<NombreGrupo, Record<string, DefinicionAjuste>>;
    correos: Record<IdCorreo, DefinicionCorreo>;
    /** Direcciones que admite cada campo de los destinatarios. */
    maxDestinos: number;
    largoNombreAsesor: number;
    textosLegales: Record<TipoTextoLegal, { min: number; max: number }>;
  };
}

/** Los valores de un formulario: los números y los textos como se escriben. */
export type Borrador = Record<string, string | boolean>;
export type Definiciones = Record<string, DefinicionAjuste>;

/** Las definiciones de los campos de un formulario: todas menos los asesores. */
export function definicionesDeFormulario(defs: Definiciones): Definiciones {
  return Object.fromEntries(Object.entries(defs).filter(([, def]) => def.tipo !== 'asesores'));
}

/**
 * Los valores guardados como borrador de formulario (`null` queda vacío). Los asesores no son un
 * campo: van en su lista.
 */
export function aBorrador(valores: Record<string, ValorAjuste | Asesor[]>): Borrador {
  return Object.fromEntries(
    Object.entries(valores).flatMap(([campo, valor]): [string, string | boolean][] =>
      Array.isArray(valor)
        ? []
        : [[campo, typeof valor === 'boolean' ? valor : valor === null ? '' : String(valor)]],
    ),
  );
}

/**
 * El error de un campo, o `null`: el rango de los números, los vacíos y el largo. El formato del
 * correo lo revisa la API, que devuelve el error de su campo.
 */
export function errorCampo(def: DefinicionAjuste, valor: string | boolean): string | null {
  if (def.tipo === 'interruptor' || def.tipo === 'asesores') return null;
  const texto = String(valor).trim();
  if (def.tipo === 'numero') {
    const n = Number(texto);
    if (!/^\d+$/.test(texto) || n < def.min || n > def.max) {
      return `Escriba un número entero entre ${def.min} y ${def.max}.`;
    }
    return null;
  }
  if (texto === '') return def.opcional ? null : 'Este campo no puede quedar vacío.';
  if (texto.length > def.max) return `Escriba hasta ${def.max} caracteres.`;
  const { variables } = def;
  if (variables && variablesEn(texto).some((v) => !variables.includes(v))) {
    return `Use solo estas palabras entre llaves: ${variables.map((v) => `{${v}}`).join(', ')}.`;
  }
  return null;
}

/** Los errores del formulario de un grupo, por campo. */
export function erroresGrupo(defs: Definiciones, borrador: Borrador): Record<string, string> {
  const errores: Record<string, string> = {};
  for (const [campo, def] of Object.entries(defs)) {
    const error = errorCampo(def, borrador[campo] ?? '');
    if (error) errores[campo] = error;
  }
  return errores;
}

/** El cuerpo de `PUT grupos/:grupo`: números como números, un texto opcional vacío como `null`. */
export function cuerpoGrupo(defs: Definiciones, borrador: Borrador): Record<string, ValorAjuste> {
  return Object.fromEntries(
    Object.entries(defs).map(([campo, def]): [string, ValorAjuste] => {
      const valor = borrador[campo] ?? '';
      if (def.tipo === 'interruptor') return [campo, valor === true];
      if (def.tipo === 'numero') return [campo, Number(String(valor).trim())];
      const texto = String(valor).trim();
      return [campo, texto === '' && def.tipo === 'texto' && def.opcional ? null : texto];
    }),
  );
}

/** ¿El formulario cambió algo de lo guardado? */
export function hayCambios(defs: Definiciones, guardado: Borrador, borrador: Borrador): boolean {
  const antes = cuerpoGrupo(defs, guardado);
  const despues = cuerpoGrupo(defs, borrador);
  return Object.keys(despues).some((campo) => antes[campo] !== despues[campo]);
}

// ─── Correos ────────────────────────────────────────────────────────────────────────────────

/** Las palabras entre llaves de un texto (como `variablesEn` de la API). */
function variablesEn(texto: string): string[] {
  return [...texto.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]!);
}

/**
 * Llena las palabras entre llaves y deja dos saltos donde hubo tres o más (como `rellenarCorreo`
 * de la API, que es lo que se envía).
 */
export function rellenar(texto: string, valores: Readonly<Record<string, string>>): string {
  return texto
    .replace(/\{([a-z_]+)\}/g, (marca, clave: string) => valores[clave] ?? marca)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** El asunto y el texto con los valores de ejemplo, para la vista previa del editor. */
export function vistaPrevia(
  def: DefinicionCorreo,
  texto: TextoCorreo,
): { asunto: string; cuerpo: string } {
  const ejemplos = Object.fromEntries(def.variables.map(([clave, , ej]) => [clave, ej]));
  return {
    asunto: rellenar(texto.asuntos[0] ?? '', ejemplos),
    cuerpo: rellenar(texto.cuerpo, ejemplos),
  };
}

/** Lo que impide guardar el correo (lo mismo que revisa la API, en sus palabras). */
export function problemasEditor(def: DefinicionCorreo, texto: TextoCorreo): string[] {
  const problemas: string[] = [];
  if (texto.asuntos.some((a) => a.trim() === '')) problemas.push('Escriba el asunto.');
  if (texto.cuerpo.trim() === '') problemas.push('Escriba el texto del correo.');
  const conocidas = new Set(def.variables.map(([clave]) => clave));
  const extranas = [
    ...new Set(
      [...texto.asuntos, texto.cuerpo].flatMap(variablesEn).filter((v) => !conocidas.has(v)),
    ),
  ];
  if (extranas.length > 0) {
    problemas.push(
      `Este correo no conoce ${extranas.map((v) => `{${v}}`).join(', ')}: use solo las palabras de la lista.`,
    );
  }
  if (!variablesEn(texto.cuerpo).includes(def.requerida)) {
    problemas.push(`Falta {${def.requerida}} en el texto: ${def.porque}`);
  }
  // Las mismas reglas que `problemasSeguridadCorreo` de shared (la API las vuelve a revisar).
  const escrito = [...texto.asuntos, texto.cuerpo].map((t) => t.replace(/\{[a-z_]+\}/g, ' '));
  if (escrito.some((t) => ENLACE_A_MANO.test(t.replace(/[\w.+-]+@[\w.-]+/g, ' ')))) {
    problemas.push('No escriba direcciones web: los enlaces los pone el sistema.');
  }
  if (texto.asuntos.some((a) => variablesEn(a).includes('enlace'))) {
    problemas.push('{enlace} va en el texto, no en el asunto.');
  }
  if (variablesEn(texto.cuerpo).filter((v) => v === 'enlace').length > 1) {
    problemas.push('Ponga {enlace} una sola vez.');
  }
  return problemas;
}

/** Un enlace o dirección web escrita a mano (igual que en shared). */
const ENLACE_A_MANO =
  /\b(?:https?:\/\/|www\.)|\b[a-z0-9-]+\.(?:com|co|net|org|tech|io|info|biz|xyz|link|ly|me|app)\b(?![@.\w])/i;

// ─── Destinatarios de un correo (ADR-050) ───────────────────────────────────────────────────

/** Lo que se escribe en cada campo: los correos separados por comas. */
export type BorradorDestinos = Record<CampoDestinos, string>;
export type ErroresDestinos = Partial<Record<CampoDestinos, string | undefined>>;
const CAMPOS: readonly CampoDestinos[] = ['para', 'cc', 'cco'];

export function aBorradorDestinos(destinos: DestinosCorreo): BorradorDestinos {
  return {
    para: destinos.para.join(', '),
    cc: destinos.cc.join(', '),
    cco: destinos.cco.join(', '),
  };
}

/** Los correos escritos: separados por comas, punto y coma o espacios, en minúsculas. */
function correosDe(texto: string): string[] {
  return texto
    .split(/[\s,;]+/)
    .filter(Boolean)
    .map((correo) => correo.toLowerCase());
}

export function leerDestinos(borrador: BorradorDestinos): DestinosCorreo {
  return {
    para: correosDe(borrador.para),
    cc: correosDe(borrador.cc),
    cco: correosDe(borrador.cco),
  };
}

export function mismosDestinos(a: DestinosCorreo, b: DestinosCorreo): boolean {
  return CAMPOS.every((campo) => a[campo].join() === b[campo].join());
}

/** El error de cada campo: un correo mal escrito, repetido o de más (la API los revisa igual). */
export function problemasDestinos(borrador: BorradorDestinos, maximo: number): ErroresDestinos {
  const errores: ErroresDestinos = {};
  const vistos = new Set<string>();
  const destinos = leerDestinos(borrador);
  for (const campo of CAMPOS) {
    const malo = destinos[campo].find((c) => !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(c));
    const repetido = destinos[campo].find((c) => {
      const ya = vistos.has(c);
      vistos.add(c);
      return ya;
    });
    if (malo) errores[campo] = `«${malo}» no es un correo válido.`;
    else if (repetido) errores[campo] = `${repetido} está repetido: escríbalo una sola vez.`;
    else if (destinos[campo].length > maximo) errores[campo] = `Escriba hasta ${maximo} correos.`;
  }
  return errores;
}

/** El texto con que vino el correo. */
export function textoOriginalDe(def: DefinicionCorreo): TextoCorreo {
  return { asuntos: def.asuntos.map(([, original]) => original), cuerpo: def.cuerpo };
}

/** Pone `marca` entre `inicio` y `fin` del texto; devuelve el texto y dónde queda el cursor. */
export function insertar(
  texto: string,
  inicio: number,
  fin: number,
  marca: string,
): { texto: string; cursor: number } {
  const a = Math.max(0, Math.min(inicio, texto.length));
  const b = Math.max(a, Math.min(fin, texto.length));
  return { texto: texto.slice(0, a) + marca + texto.slice(b), cursor: a + marca.length };
}
