/**
 * Ajustes que el panel cambia en «Configuración» (docs/11 etapa 7, ADR-042). Cada uno tiene su
 * valor original (el que el sistema traía fijo en el código) y sus topes. Decisión del usuario
 * (2026-12-17): en la seguridad del panel y en las importaciones, el valor de hoy es el máximo;
 * solo se endurecen. Los mínimos evitan que alguien deje el panel o el asesor sin poder usarse
 * (context/12 B94 punto 17, confirmados por el usuario el 2026-12-18).
 *
 * Se guardan en la tabla `Ajuste` (una fila por grupo, JSON). Sin fila, o con un valor que no
 * cumple, vale el original: `valoresVigentes` nunca devuelve algo fuera de los topes.
 */
import {
  type AsesorComercial,
  ASESORES_ORIGINALES,
  esListaAsesores,
  MAX_ASESORES,
} from './asesores.js';
import {
  CORREO_COMERCIAL,
  DIRECCION_BODEGA,
  RAZON_SOCIAL,
  SITIO_WEB,
  TELEFONOS_COMERCIAL,
  TEXTO_WHATSAPP,
  VARIABLES_WHATSAPP,
} from './contacto.js';
import { esCorreoValido } from './correo.js';
import { MAX_UNIDADES_LINEA, NOTA_CONFIRMACION, TEXTO_SOBRE_STOCK } from './cotizacion.js';
import { LARGO_MAXIMO_MENSAJE_CHAT } from './asesor.js';
import { LARGO_MAXIMO_COMENTARIO } from './retroalimentacion.js';

export interface DefinicionNumero {
  tipo: 'numero';
  min: number;
  max: number;
  original: number;
}

export interface DefinicionTexto {
  tipo: 'texto';
  /** Caracteres como máximo. */
  max: number;
  original: string | null;
  /** Puede quedar vacío (`null`). */
  opcional?: true;
  /** Debe ser un correo. */
  correo?: true;
  /** Las palabras entre llaves que puede llevar; las demás no se aceptan. */
  variables?: readonly string[];
}

export interface DefinicionInterruptor {
  tipo: 'interruptor';
  original: boolean;
}

/** La lista de asesores comerciales (ADR-051): se guarda aparte del resto de su grupo. */
export interface DefinicionAsesores {
  tipo: 'asesores';
  /** Cuántos como máximo; siempre queda al menos uno. */
  max: number;
  original: readonly AsesorComercial[];
}

export type DefinicionAjuste =
  DefinicionNumero | DefinicionTexto | DefinicionInterruptor | DefinicionAsesores;

const numero = (min: number, max: number, original: number): DefinicionNumero => ({
  tipo: 'numero',
  min,
  max,
  original,
});

export const GRUPOS_AJUSTES = {
  /** Salen en la cotización en PDF, en los correos, en «Hablar con un asesor» y en Offi. */
  empresa: {
    razonSocial: { tipo: 'texto', max: 120, original: RAZON_SOCIAL },
    sitioWeb: { tipo: 'texto', max: 120, original: SITIO_WEB },
    direccionBodega: { tipo: 'texto', max: 160, original: DIRECCION_BODEGA },
    correoComercial: { tipo: 'texto', max: 254, original: CORREO_COMERCIAL, correo: true },
    /** Quiénes atienden por WhatsApp y por teléfono, en el orden en que salen (ADR-051). */
    asesores: { tipo: 'asesores', max: MAX_ASESORES, original: ASESORES_ORIGINALES },
    /** El mensaje ya escrito al abrir WhatsApp desde «Hablar con …» (`mensajeWhatsApp`). */
    textoWhatsapp: {
      tipo: 'texto',
      max: 300,
      original: TEXTO_WHATSAPP,
      variables: VARIABLES_WHATSAPP,
    },
    /** Reply-To del correo de la cotización: la respuesta del cliente llega aquí. */
    correoRespuestas: { tipo: 'texto', max: 254, original: null, correo: true, opcional: true },
  },
  /** Lo que ve el cliente cuando una línea no se puede confirmar; nunca dice cuánto hay. */
  cotizacion: {
    textoSobreStock: { tipo: 'texto', max: 200, original: TEXTO_SOBRE_STOCK },
    textoAgotado: {
      tipo: 'texto',
      max: 200,
      original: 'Agotado: comercial confirma la disponibilidad.',
    },
    textoProximamente: {
      tipo: 'texto',
      max: 200,
      original: 'Próximamente: comercial confirma la disponibilidad.',
    },
    notaConfirmacion: { tipo: 'texto', max: 300, original: NOTA_CONFIRMACION },
    maxUnidadesLinea: numero(1, MAX_UNIDADES_LINEA, MAX_UNIDADES_LINEA),
  },
  /** Adaptado a la contraseña de los clientes (decisión 1 de docs/11). */
  clientes: {
    minutosSinUso: numero(10, 30, 30),
    largoMensaje: numero(200, LARGO_MAXIMO_MENSAJE_CHAT, LARGO_MAXIMO_MENSAJE_CHAT),
    largoComentario: numero(100, LARGO_MAXIMO_COMENTARIO, LARGO_MAXIMO_COMENTARIO),
  },
  /** Valores más bajos protegen más, salvo el bloqueo: más largo protege más. */
  seguridad: {
    minutosSinUso: numero(5, 30, 30),
    horasMaximas: numero(1, 8, 8),
    minutosReautenticacion: numero(1, 5, 5),
    minutosCodigoApp: numero(2, 10, 10),
    intentosBloqueo: numero(3, 5, 5),
    minutosPrimerBloqueo: numero(15, 60, 15),
  },
  /** Apagadas por defecto; las enciende y apaga el panel (ADR-051). */
  ia: {
    evaluador: { tipo: 'interruptor', original: false },
    comentariosOptimizador: { tipo: 'interruptor', original: false },
    memoriaDesdeConversacion: { tipo: 'interruptor', original: false },
    diasVigenciaMedicion: numero(1, 30, 30),
  },
  importaciones: {
    megasArchivo: numero(1, 10, 10),
    subidasPorHora: numero(1, 20, 20),
    abiertasPorAdmin: numero(1, 3, 3),
    horasVistaPrevia: numero(1, 24, 24),
  },
} as const satisfies Record<string, Record<string, DefinicionAjuste>>;

export type GrupoAjustes = keyof typeof GRUPOS_AJUSTES;
export const NOMBRES_GRUPOS = Object.keys(GRUPOS_AJUSTES) as GrupoAjustes[];

type ValorDe<D> = D extends DefinicionNumero
  ? number
  : D extends DefinicionInterruptor
    ? boolean
    : D extends DefinicionAsesores
      ? AsesorComercial[]
      : D extends { opcional: true }
        ? string | null
        : string;

export type ValoresAjustes<G extends GrupoAjustes> = {
  -readonly [K in keyof (typeof GRUPOS_AJUSTES)[G]]: ValorDe<(typeof GRUPOS_AJUSTES)[G][K]>;
};

/**
 * Un correo sencillo: sin comillas, comas, `<>` ni espacios, que en un encabezado (Reply-To)
 * podrían agregar otro destinatario.
 */
const CORREO = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

/** ¿El valor cumple la definición? (lo mismo que revisa la API al guardar). */
export function valorValido(definicion: DefinicionAjuste, valor: unknown): boolean {
  switch (definicion.tipo) {
    case 'numero':
      return (
        typeof valor === 'number' &&
        Number.isInteger(valor) &&
        valor >= definicion.min &&
        valor <= definicion.max
      );
    case 'interruptor':
      return typeof valor === 'boolean';
    case 'asesores':
      return esListaAsesores(valor);
    case 'texto':
      if (valor === null) return definicion.opcional === true;
      if (typeof valor !== 'string' || valor.trim() === '' || valor.length > definicion.max) {
        return false;
      }
      if (definicion.correo && !CORREO.test(valor)) return false;
      if (
        definicion.variables &&
        variablesEn(valor).some((v) => !definicion.variables?.includes(v))
      ) {
        return false;
      }
      return true;
  }
}

/** Los valores originales de un grupo. */
export function valoresOriginales<G extends GrupoAjustes>(grupo: G): ValoresAjustes<G> {
  const definiciones = GRUPOS_AJUSTES[grupo] as Record<string, DefinicionAjuste>;
  return Object.fromEntries(
    Object.entries(definiciones).map(([clave, d]) => [clave, d.original]),
  ) as ValoresAjustes<G>;
}

/**
 * Los valores que rigen: los guardados que cumplen su definición y, para los demás, el original.
 * `crudo` es el JSON de la fila (o `null` si no hay fila).
 */
export function valoresVigentes<G extends GrupoAjustes>(
  grupo: G,
  crudo: unknown,
): ValoresAjustes<G> {
  const definiciones = GRUPOS_AJUSTES[grupo] as Record<string, DefinicionAjuste>;
  const guardado =
    crudo !== null && typeof crudo === 'object' && !Array.isArray(crudo)
      ? grupo === 'empresa'
        ? conAsesores(crudo as Record<string, unknown>)
        : (crudo as Record<string, unknown>)
      : {};
  return Object.fromEntries(
    Object.entries(definiciones).map(([clave, d]) => {
      const valor = guardado[clave];
      return [clave, valor !== undefined && valorValido(d, valor) ? valor : d.original];
    }),
  ) as ValoresAjustes<G>;
}

/**
 * Lo que se guardó hasta la 0.26 traía uno o dos teléfonos sueltos, sin nombre: valen como lista
 * de asesores hasta que alguien la guarde.
 */
function conAsesores(crudo: Record<string, unknown>): Record<string, unknown> {
  if (crudo['asesores'] !== undefined || crudo['telefonoComercial'] === undefined) return crudo;
  const asesores = [crudo['telefonoComercial'], crudo['otroTelefonoComercial']]
    .filter((t) => typeof t === 'string' && t !== '')
    .map((telefono) => ({ nombre: null, telefono }));
  return { ...crudo, asesores };
}

// ─── Correos ────────────────────────────────────────────────────────────────────────────────

/** Una palabra entre llaves que se llena al enviar: clave, descripción y valor de ejemplo. */
export type VariableCorreo = readonly [clave: string, descripcion: string, ejemplo: string];

export interface DefinicionCorreo {
  nombre: string;
  para: string;
  cuando: string;
  /** Etiqueta y texto original de cada asunto (la alerta del gasto tiene tres). */
  asuntos: readonly (readonly [etiqueta: string, original: string])[];
  cuerpo: string;
  variables: readonly VariableCorreo[];
  /** La variable que no puede faltar en el texto, y por qué. */
  requerida: string;
  porque: string;
  /** El adjunto, si lleva. */
  adjunto: string | null;
  /** A quién llega y si el panel puede agregar destinatarios. */
  destinos: DefinicionDestinos;
}

export interface DefinicionDestinos {
  /** Quien lo recibe siempre; `null` si solo lo reciben los que escriba el admin. */
  fijo: string | null;
  /** Por qué no se le pueden agregar destinatarios; `null` si se puede. */
  bloqueo: string | null;
  /** Ayuda del campo «Para» en el panel. */
  ayuda: string;
}

/** A quién más llega un correo: lo que el admin escribe en Para, Copia y Copia oculta. */
export interface DestinosCorreo {
  para: string[];
  cc: string[];
  cco: string[];
}

/** Direcciones por campo: cada una gasta del cupo diario del proveedor. */
export const MAX_DESTINOS_CORREO = 10;

/** Largos máximos de un asunto y del texto de un correo. */
export const MAX_ASUNTO_CORREO = 160;
export const MAX_CUERPO_CORREO = 4000;

/** Como los llena `telefonosDeAsesores` con los dos asesores que aún no tienen nombre. */
const TELEFONOS_EJEMPLO = TELEFONOS_COMERCIAL.join(' o ');

const PARA_CLIENTE: DefinicionDestinos = {
  fijo: 'El cliente',
  bloqueo: null,
  ayuda: 'El cliente lo recibe siempre. Los que agregue aquí los ve el cliente en el correo.',
};

/**
 * Los correos que se editan en el panel (decisión del usuario, 2026-12-17). Los textos originales
 * son los que el sistema enviaba fijos: con los valores reales, `rellenarCorreo` da lo mismo de
 * antes. Los de seguridad del admin y el aviso de la copia a comercial quedan fijos.
 */
export const CORREOS_EDITABLES = {
  contrasena_creada: {
    nombre: 'Contraseña creada',
    para: 'el cliente que creó su contraseña',
    cuando: 'la primera vez que el cliente crea su contraseña.',
    asuntos: [['Asunto', 'Se creó una contraseña para su cuenta en Interoffice']],
    cuerpo: [
      'Se creó una contraseña para entrar con su documento al asesor de Comercializadora Interoffice.',
      '',
      'Si fue usted, no tiene que hacer nada.',
      'Si no fue usted, comuníquese con Interoffice cuanto antes: llame a comercial ({telefonos}) o escriba a {correo_comercial}.',
    ].join('\n'),
    variables: [
      ['telefonos', 'Teléfonos de comercial', TELEFONOS_EJEMPLO],
      ['correo_comercial', 'Correo de comercial', CORREO_COMERCIAL],
    ],
    requerida: 'telefonos',
    porque: 'si no fue el cliente, no sabría a quién llamar.',
    adjunto: null,
    destinos: PARA_CLIENTE,
  },
  enlace_recuperacion: {
    nombre: 'Enlace para cambiar la contraseña',
    para: 'el cliente que olvidó su contraseña',
    cuando: 'cuando el cliente toca «¿Olvidó su contraseña?».',
    asuntos: [['Asunto', 'Cambie su contraseña de Interoffice']],
    cuerpo: [
      'Pidieron cambiar la contraseña para entrar con su documento al asesor de Comercializadora Interoffice.',
      '',
      'Para elegir una nueva, abra este enlace:',
      '{enlace}',
      '',
      'El enlace sirve una sola vez y durante {minutos} minutos. No lo comparta: quien lo tenga puede cambiar su contraseña.',
      '',
      'Si no lo pidió usted, ignore este correo: su contraseña sigue igual.',
    ].join('\n'),
    variables: [
      ['enlace', 'El enlace', 'https://asesor.noevia.tech/recuperar#EJEMPLO'],
      ['minutos', 'Minutos que dura', '30'],
    ],
    requerida: 'enlace',
    porque: 'sin él, el cliente no puede cambiar su contraseña.',
    adjunto: null,
    destinos: {
      fijo: 'El cliente',
      bloqueo:
        'Este correo le llega solo al cliente: lleva un enlace para cambiar su contraseña, y quien reciba una copia podría entrar a su cuenta.',
      ayuda: '',
    },
  },
  contrasena_cambiada: {
    nombre: 'Contraseña cambiada',
    para: 'el cliente que cambió su contraseña con el enlace',
    cuando: 'cuando el cliente cambia la contraseña con el enlace del correo.',
    asuntos: [['Asunto', 'Se cambió la contraseña de su cuenta en Interoffice']],
    cuerpo: [
      'Se cambió la contraseña para entrar con su documento al asesor de Comercializadora Interoffice, con el enlace que enviamos a este correo.',
      '',
      'Si fue usted, no tiene que hacer nada.',
      'Si no fue usted, comuníquese con Interoffice cuanto antes: llame a comercial ({telefonos}) o escriba a {correo_comercial}.',
    ].join('\n'),
    variables: [
      ['telefonos', 'Teléfonos de comercial', TELEFONOS_EJEMPLO],
      ['correo_comercial', 'Correo de comercial', CORREO_COMERCIAL],
    ],
    requerida: 'telefonos',
    porque: 'si no fue el cliente, no sabría a quién llamar.',
    adjunto: null,
    destinos: PARA_CLIENTE,
  },
  cotizacion: {
    nombre: 'Cotización al cliente',
    para: 'el cliente que pidió la cotización; si responde, la respuesta llega a comercial',
    cuando: 'cuando el cliente pide que le envíen la cotización.',
    asuntos: [['Asunto', 'Su cotización N.º {numero} de Interoffice']],
    cuerpo: [
      'Adjuntamos la cotización N.º {numero} que pidió en el asesor de Interoffice.',
      '',
      'Subtotal: {subtotal}',
      'IVA {iva_porcentaje} %: {iva}',
      'Total: {total}',
      '',
      '{nota_confirmacion}',
      '',
      'Para hacer el pedido, envíe la orden de compra como indican las condiciones comerciales',
      'del PDF, o comuníquese con comercial ({telefonos}) o escriba a {correo_comercial}.',
      '',
      'Si usted no pidió esta cotización, ignore este correo.',
    ].join('\n'),
    variables: [
      ['numero', 'Número', '000123'],
      ['subtotal', 'Subtotal', '$ 1.250.000'],
      ['iva_porcentaje', 'Porcentaje del IVA', '19'],
      ['iva', 'Valor del IVA', '$ 237.500'],
      ['total', 'Total', '$ 1.487.500'],
      [
        'nota_confirmacion',
        'Solo si hay líneas por confirmar',
        'Algunas líneas están sujetas a confirmación de comercial.',
      ],
      ['telefonos', 'Teléfonos de comercial', TELEFONOS_EJEMPLO],
      ['correo_comercial', 'Correo de comercial', CORREO_COMERCIAL],
    ],
    requerida: 'numero',
    porque: 'el cliente no sabría qué cotización recibió.',
    adjunto:
      'cotizacion-000123.pdf, con las condiciones, la garantía y las advertencias al pie de la letra.',
    destinos: PARA_CLIENTE,
  },
  alerta_gasto: {
    nombre: 'Alerta del gasto de la IA',
    para: 'los administradores del panel',
    cuando: 'cuando el gasto del mes llega a un umbral de alerta, al tope o a 2 veces el tope.',
    asuntos: [
      ['Asunto al llegar a un umbral', 'Gasto de la IA: {porcentaje} % del tope de {mes}'],
      ['Asunto al alcanzar el tope', 'Gasto de la IA: se alcanzó el tope de {mes}'],
      [
        'Asunto al llegar a 2 veces el tope',
        'Gasto de la IA: llegó a {veces} veces el tope de {mes}',
      ],
    ],
    cuerpo: [
      'El gasto de la IA del asesor de Interoffice alcanzó estos umbrales:',
      '',
      '{umbrales}',
      '',
      '{consecuencia}',
      'El detalle está en el panel, en Gasto de IA.',
      '',
      'Este aviso es automático; no responda este correo.',
    ].join('\n'),
    variables: [
      [
        'umbrales',
        'Umbrales alcanzados',
        '- diciembre de 2026: 80 % del tope (US$ 40,00 de US$ 50,00).',
      ],
      ['consecuencia', 'Qué hace la IA al tope', 'Al llegar al tope, la IA se detiene.'],
      ['porcentaje', 'Porcentaje del tope', '80'],
      ['mes', 'Mes', 'diciembre de 2026'],
      ['veces', 'Veces el tope', '2'],
    ],
    requerida: 'umbrales',
    porque: 'el aviso no diría cuánto se ha gastado.',
    adjunto: null,
    destinos: {
      fijo: 'Todos los administradores activos del panel',
      bloqueo: null,
      ayuda:
        'Los administradores la reciben siempre, en copia oculta. Los que agregue aquí se suman.',
    },
  },
  solicitud_asesor: {
    nombre: 'Un cliente pide un asesor',
    para: 'los asesores que usted escriba; sin ninguno, el correo de comercial',
    cuando: 'cuando el cliente toca «Contactar asesor» y envía la solicitud.',
    asuntos: [['Asunto', '{cliente} necesita hablar con un asesor']],
    cuerpo: [
      '{cliente} necesita que un asesor lo contacte. Lo pidió en el asesor virtual de Interoffice.',
      '',
      'Documento: {documento}',
      'Correo: {correo_cliente}',
      '',
      '{comentario}',
      '',
      '{cotizacion}',
      '',
      '{productos}',
      '',
      'Si responde este correo, la respuesta le llega al cliente.',
    ].join('\n'),
    variables: [
      ['cliente', 'Nombre del cliente', 'Muebles del Caribe S.A.S.'],
      ['documento', 'Documento', 'NIT 900123456-7'],
      ['correo_cliente', 'Correo del cliente', 'compras@ejemplo.co'],
      [
        'comentario',
        'Lo que escribió el cliente',
        'Comentario del cliente:\n> Quiero revisar las cantidades. Me pueden llamar en la tarde.',
      ],
      [
        'cotizacion',
        'Solo si cotizó en esta visita',
        'Va adjunta la cotización N.º 000123 que pidió en esta visita.',
      ],
      [
        'productos',
        'Solo si tiene productos sin cotizar',
        'Productos que eligió y no ha enviado en una cotización:\n- 4 × TREK',
      ],
    ],
    requerida: 'correo_cliente',
    porque: 'el asesor no sabría a quién responder.',
    adjunto: 'cotizacion-000123.pdf, solo si el cliente pidió una cotización en esta visita.',
    destinos: {
      fijo: null,
      bloqueo: null,
      ayuda:
        'Los asesores que reciben la solicitud. Si lo deja vacío, llega al correo de comercial (Empresa y contacto).',
    },
  },
} as const satisfies Record<string, DefinicionCorreo>;

export type IdCorreo = keyof typeof CORREOS_EDITABLES;
export const IDS_CORREOS = Object.keys(CORREOS_EDITABLES) as IdCorreo[];

/** ¿El admin puede agregarle destinatarios? El enlace de la contraseña, no. */
export function admiteDestinos(id: IdCorreo): boolean {
  const d: DefinicionCorreo = CORREOS_EDITABLES[id];
  return d.destinos.bloqueo === null;
}

const CAMPOS_DESTINOS = ['para', 'cc', 'cco'] as const;

/**
 * Los destinatarios guardados que sirven. Los de un correo que no los admite no cuentan, aunque
 * alguien los haya escrito en la BD.
 */
export function destinosVigentes(id: IdCorreo, crudo: unknown): DestinosCorreo {
  const destinos: DestinosCorreo = { para: [], cc: [], cco: [] };
  if (!admiteDestinos(id) || crudo === null || typeof crudo !== 'object') return destinos;
  for (const campo of CAMPOS_DESTINOS) {
    const lista = (crudo as Record<string, unknown>)[campo];
    if (!Array.isArray(lista)) continue;
    destinos[campo] = lista
      .filter((c): c is string => typeof c === 'string' && esCorreoValido(c))
      .slice(0, MAX_DESTINOS_CORREO);
  }
  return destinos;
}

/**
 * Los destinatarios de un envío: los de siempre más los del panel, sin repetir a nadie. Quien va
 * en Para no recibe además copia, y quien va en Copia no recibe copia oculta.
 */
export function repartirDestinos(
  fijos: readonly string[],
  destinos: DestinosCorreo,
): DestinosCorreo {
  const vistos = new Set<string>();
  const nuevos = (lista: readonly string[]) =>
    lista.filter((correo) => {
      const clave = correo.toLowerCase();
      if (vistos.has(clave)) return false;
      vistos.add(clave);
      return true;
    });
  return {
    para: nuevos([...fijos, ...destinos.para]),
    cc: nuevos(destinos.cc),
    cco: nuevos(destinos.cco),
  };
}

/** Cuántos correos gasta un envío (el proveedor cuenta cada destinatario). */
export function contarDestinos({ para, cc, cco }: DestinosCorreo): number {
  return para.length + cc.length + cco.length;
}

/** Un correo como se guarda: un texto por asunto y el cuerpo. */
export interface TextoCorreo {
  asuntos: string[];
  cuerpo: string;
}

export function textoOriginal(id: IdCorreo): TextoCorreo {
  const d: DefinicionCorreo = CORREOS_EDITABLES[id];
  return { asuntos: d.asuntos.map(([, t]) => t), cuerpo: d.cuerpo };
}

/** Las palabras entre llaves de un texto. */
export function variablesEn(texto: string): string[] {
  return [...texto.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]!);
}

/**
 * Los problemas de un texto editado: variables que el correo no conoce y la requerida que falta.
 * Vacío si se puede guardar.
 */
export function problemasCorreo(id: IdCorreo, texto: TextoCorreo): string[] {
  const d: DefinicionCorreo = CORREOS_EDITABLES[id];
  const conocidas = new Set(d.variables.map(([clave]) => clave));
  const problemas: string[] = [];
  if (texto.asuntos.length !== d.asuntos.length) problemas.push('Faltan asuntos.');
  const todas = [...texto.asuntos, texto.cuerpo].flatMap(variablesEn);
  const extranas = [...new Set(todas.filter((v) => !conocidas.has(v)))];
  if (extranas.length > 0) {
    problemas.push(
      `Este correo no conoce ${extranas.map((v) => `{${v}}`).join(', ')}: use solo las palabras de la lista.`,
    );
  }
  if (!variablesEn(texto.cuerpo).includes(d.requerida)) {
    problemas.push(`Falta {${d.requerida}} en el texto: ${d.porque}`);
  }
  problemas.push(...problemasSeguridadCorreo(texto));
  return problemas;
}

/** Un enlace o dirección web escrita a mano. */
const ENLACE_A_MANO =
  /\b(?:https?:\/\/|www\.)|\b[a-z0-9-]+\.(?:com|co|net|org|tech|io|info|biz|xyz|link|ly|me|app)\b(?![@.\w])/i;

/**
 * Las reglas que protegen a quien recibe el correo (ADR-042): con una sesión robada, alguien
 * podría poner un enlace engañoso en un correo que sale con el remitente de Interoffice. Los
 * enlaces solo los pone el sistema, y `{enlace}` va una sola vez y en el texto, no en el asunto.
 */
export function problemasSeguridadCorreo(texto: TextoCorreo): string[] {
  const problemas: string[] = [];
  // Sin las palabras entre llaves: el enlace que pone el sistema sí vale.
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

/** El correo guardado si sirve; si no (o no hay), el original. */
export function textoVigente(id: IdCorreo, crudo: unknown): TextoCorreo {
  if (crudo !== null && typeof crudo === 'object' && !Array.isArray(crudo)) {
    const { asuntos, cuerpo } = crudo as Record<string, unknown>;
    if (
      Array.isArray(asuntos) &&
      asuntos.every(
        (a) => typeof a === 'string' && a.trim() !== '' && a.length <= MAX_ASUNTO_CORREO,
      ) &&
      typeof cuerpo === 'string' &&
      cuerpo.trim() !== '' &&
      cuerpo.length <= MAX_CUERPO_CORREO
    ) {
      const texto = { asuntos: asuntos as string[], cuerpo };
      if (problemasCorreo(id, texto).length === 0) return texto;
    }
  }
  return textoOriginal(id);
}

/**
 * Llena las palabras entre llaves. Una variable vacía no deja renglones de más: tres saltos o
 * más quedan en dos (así, sin `{nota_confirmacion}`, el correo queda como antes).
 */
export function rellenarCorreo(texto: string, valores: Readonly<Record<string, string>>): string {
  return texto
    .replace(/\{([a-z_]+)\}/g, (marca, clave: string) => valores[clave] ?? marca)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
