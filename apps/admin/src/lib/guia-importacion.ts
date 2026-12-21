/**
 * Guía «Cómo preparar el archivo» del asistente de importación (diseño `PanelImportacion`,
 * docs/11 etapa 4). Los textos son los del diseño, revisados contra los lectores de
 * `packages/importacion` y sus plantillas: los títulos de las columnas son los que buscan los
 * lectores, y lo que dice cada columna es lo que revisan. Sin el código al correo de la lista 2
 * (ADR-036, context/12 B94 punto 13).
 */
import type { TipoImportacion } from './importaciones';

export interface ColumnaGuia {
  titulo: string;
  obligatoria: string;
  ayuda: string;
  ejemplo: string;
}

export interface GuiaImportacion {
  /** Hoja de datos de la plantilla. */
  hoja: string;
  /** Nombre con el que se descarga la plantilla (el de la API). */
  plantilla: string;
  /** Inicio del nombre recomendado; se completa con la fecha (`nombreRecomendado`). */
  prefijo: string;
  columnas: readonly ColumnaGuia[];
  /** Filas de ejemplo de la hoja, desde la fila 2; `seccion` es una fila con solo GRUPO. */
  filas: readonly { celdas: readonly string[]; seccion?: boolean }[];
  pasos: readonly (readonly [string, string])[];
  consejos: readonly Consejo[];
}

export interface Consejo {
  /** `true`: algo que conviene hacer (visto verde); `false`: algo que evitar (equis roja). */
  bien: boolean;
  texto: string;
}

export const GUIAS: Record<TipoImportacion, GuiaImportacion> = {
  LISTA: {
    hoja: 'LISTA DE PRECIOS',
    plantilla: 'plantilla-lista-precios.xlsx',
    prefijo: 'lista-1',
    columnas: [
      {
        titulo: 'GRUPO',
        obligatoria: 'Solo en la fila de sección',
        ayuda:
          'Nombre de la sección (p. ej. SILLAS GERENTES). Una fila con solo GRUPO abre una sección que aplica a las filas siguientes.',
        ejemplo: 'SILLAS DE EJEMPLO',
      },
      {
        titulo: 'CODIGO',
        obligatoria: 'Sí, salvo adicionales',
        ayuda: 'Código del producto. Puede ir vacío en los adicionales que no lo tienen.',
        ejemplo: '000-0000-000001',
      },
      {
        titulo: 'REFERENCIA',
        obligatoria: 'Sí',
        ayuda: 'Referencia del producto. También se acepta el título RFERENCIA del Excel actual.',
        ejemplo: 'SILLA EJEMPLO',
      },
      {
        titulo: 'DESCRIPCION',
        obligatoria: 'No',
        ayuda: 'Descripción del producto (hasta 1.000 caracteres).',
        ejemplo: 'SILLA DE EJEMPLO BRAZOS FIJOS',
      },
      {
        titulo: 'VALOR UNITARIO',
        obligatoria: 'Sí',
        ayuda:
          'Pesos enteros, mayores que cero y antes de IVA. Si varios ítems se venden juntos, combine sus celdas de precio y escriba el precio en la primera.',
        ejemplo: '100000',
      },
    ],
    filas: [
      { celdas: ['SILLAS DE EJEMPLO', '', '', '', ''], seccion: true },
      {
        celdas: [
          '',
          '000-0000-000001',
          'SILLA EJEMPLO',
          'SILLA DE EJEMPLO BRAZOS FIJOS',
          '100.000',
        ],
      },
    ],
    pasos: [
      [
        'Cree los productos',
        'Los precios solo se cargan a productos que ya existen en el catálogo. Créelos primero en Productos.',
      ],
      [
        'Descargue la plantilla',
        'O use el Excel de listas de siempre: se acepta con sus celdas combinadas.',
      ],
      ['Un archivo por lista', 'Al importar elige de qué lista son los precios.'],
      ['Guárdelo como .xlsx', 'Libro de Excel, hasta 10 MB.'],
      ['Súbalo y revise', 'La vista previa muestra los errores por fila y lo que cambiaría.'],
      ['Aplique', 'Nada cambia hasta que usted lo aplique.'],
    ],
    consejos: [
      {
        bien: true,
        texto:
          'Antes de los productos de cada sección, deje una fila con solo el nombre de la sección en GRUPO.',
      },
      {
        bien: true,
        texto: 'Escriba los precios sin IVA y sin decimales: 100000, no 119000 ni 100.000,50.',
      },
      {
        bien: true,
        texto:
          'Use «Agregar y actualizar» para cambiar algunos precios. «Reemplazar» quita de la lista los precios que no vengan en el archivo.',
      },
      {
        bien: false,
        texto:
          'No use fórmulas: de una celda con fórmula se toma el último valor que guardó Excel, que puede no ser el que ve.',
      },
      {
        bien: false,
        texto: 'Una fila sin producto en el catálogo es un error y detiene la importación.',
      },
    ],
  },
  STOCK: {
    hoja: 'STOCK',
    plantilla: 'plantilla-stock.xlsx',
    prefijo: 'stock',
    columnas: [
      {
        titulo: 'CODIGO',
        obligatoria: 'Sí, salvo adicionales',
        ayuda: 'Código del producto, igual que en la lista de precios.',
        ejemplo: '000-0000-000001',
      },
      {
        titulo: 'REFERENCIA',
        obligatoria: 'Sí',
        ayuda: 'Referencia del producto, igual que en la lista. Con el código identifica el ítem.',
        ejemplo: 'SILLA EJEMPLO',
      },
      {
        titulo: 'STOCK',
        obligatoria: 'Sí, salvo NO_APLICA',
        ayuda: 'Unidades disponibles: entero, 0 o más. Vacío si el estado es NO_APLICA.',
        ejemplo: '0',
      },
      {
        titulo: 'ESTADO',
        obligatoria: 'Sí',
        ayuda:
          'DISPONIBLE (stock mayor que 0) · AGOTADO (stock 0) · PROXIMAMENTE (llega en la fecha de DISPONIBLE DESDE) · NO_APLICA (no maneja stock).',
        ejemplo: 'PROXIMAMENTE',
      },
      {
        titulo: 'DISPONIBLE DESDE',
        obligatoria: 'No',
        ayuda: 'Fecha AAAA-MM-DD en que llega. Es para PROXIMAMENTE.',
        ejemplo: '2027-02-01',
      },
      { titulo: 'NOTA', obligatoria: 'No', ayuda: 'Nota interna.', ejemplo: '—' },
    ],
    filas: [
      { celdas: ['000-0000-000001', 'SILLA EJEMPLO', '0', 'PROXIMAMENTE', '2027-02-01', ''] },
    ],
    pasos: [
      ['Descargue la plantilla', 'Trae las columnas y las listas desplegables de ESTADO.'],
      ['Un producto por fila', 'Con el mismo código y referencia de la lista de precios.'],
      ['Guárdelo como .xlsx', 'Libro de Excel, hasta 10 MB.'],
      ['Súbalo y revise', 'La vista previa dice qué corregir en cada fila.'],
      ['Aplique', 'Si alguna fila tiene un error, no se importa nada.'],
    ],
    consejos: [
      {
        bien: true,
        texto:
          'Copie el código y la referencia desde la lista de precios para que coincidan exactamente.',
      },
      { bien: true, texto: 'Los adicionales sin código van solo con la referencia.' },
      {
        bien: true,
        texto: 'Los productos que no estén en el archivo no se tocan; la vista previa lo avisa.',
      },
      { bien: false, texto: 'No repita un producto: es un error.' },
      {
        bien: false,
        texto: 'No use fórmulas: las celdas con fórmulas se rechazan. Pegue solo valores.',
      },
      { bien: false, texto: 'No combine celdas: se rechazan.' },
    ],
  },
  CLIENTES: {
    hoja: 'CLIENTES',
    plantilla: 'plantilla-clientes.xlsx',
    prefijo: 'clientes',
    columnas: [
      {
        titulo: 'TIPO DE CLIENTE',
        obligatoria: 'Sí',
        ayuda: 'EMPRESA o PERSONA NATURAL.',
        ejemplo: 'EMPRESA',
      },
      {
        titulo: 'TIPO DE DOCUMENTO',
        obligatoria: 'Sí',
        ayuda:
          'NIT, CC (cédula de ciudadanía) o CE (cédula de extranjería). Una empresa va con NIT.',
        ejemplo: 'NIT',
      },
      {
        titulo: 'NÚMERO DE DOCUMENTO',
        obligatoria: 'Sí',
        ayuda:
          'Solo el número, sin DV; los puntos y espacios se quitan. Para NIT también se acepta «número-DV» si la columna DV está vacía.',
        ejemplo: '999000001',
      },
      {
        titulo: 'DV',
        obligatoria: 'Solo con NIT',
        ayuda: 'Dígito de verificación del NIT; se comprueba. Vacío para CC y CE.',
        ejemplo: '2',
      },
      {
        titulo: 'NOMBRE O RAZÓN SOCIAL',
        obligatoria: 'Sí',
        ayuda: 'Nombre de la persona o razón social de la empresa (hasta 200 caracteres).',
        ejemplo: 'EMPRESA DE EJEMPLO S.A.S.',
      },
      {
        titulo: 'CORREO',
        obligatoria: 'Sí',
        ayuda: 'A este correo le llegan las cotizaciones y los avisos de su contraseña.',
        ejemplo: 'compras@example.com',
      },
      {
        titulo: 'LISTA DE PRECIOS',
        obligatoria: 'Sí',
        ayuda: '1 = cliente final · 2 = cliente final repetitivo.',
        ejemplo: '2',
      },
    ],
    filas: [
      {
        celdas: [
          'EMPRESA',
          'NIT',
          '999000001',
          '2',
          'EMPRESA DE EJEMPLO S.A.S.',
          'compras@example.com',
          '2',
        ],
      },
    ],
    pasos: [
      ['Descargue la plantilla', 'Trae las columnas y las listas desplegables.'],
      ['Un cliente por fila', 'Desde la fila 2.'],
      ['Guárdelo como .xlsx', 'Libro de Excel, hasta 10 MB.'],
      [
        'Súbalo y revise',
        'La vista previa muestra los errores por fila sin repetir los datos del cliente.',
      ],
      ['Aplique', 'Nada cambia hasta que usted lo aplique.'],
    ],
    consejos: [
      {
        bien: true,
        texto:
          'Dé formato de texto a la columna del documento para que Excel no lo cambie. Los ceros a la izquierda se quitan.',
      },
      {
        bien: true,
        texto:
          'Revise que cada correo sea el del cliente: allí le llegan las cotizaciones y los avisos de su contraseña.',
      },
      {
        bien: true,
        texto: 'Si dos clientes comparten correo, la vista previa lo avisa; puede continuar.',
      },
      {
        bien: false,
        texto:
          'No repita el mismo tipo y número de documento: esa fila tendría un error y no se importaría nada.',
      },
      {
        bien: false,
        texto: 'No use fórmulas: las celdas con fórmulas se rechazan. Pegue solo valores.',
      },
      { bien: false, texto: 'No combine celdas: se rechazan.' },
    ],
  },
};

/** Consejos de todo tipo de archivo: van después de los propios. */
export const CONSEJOS_GENERALES: readonly Consejo[] = [
  { bien: true, texto: 'Deje los títulos de la fila 1 tal como vienen en la plantilla.' },
  { bien: false, texto: 'No agregue columnas ni cambie los títulos.' },
  { bien: true, texto: 'Pruebe primero con pocas filas si es la primera vez.' },
];

/** Partes de la guía (pestañas del diseño). */
export const PARTES_GUIA = [
  ['pasos', 'Paso a paso'],
  ['archivo', 'Nombre y formato'],
  ['columnas', 'Columnas'],
  ['consejos', 'Recomendaciones'],
] as const;
export type ParteGuia = (typeof PARTES_GUIA)[number][0];

/** Letra de la columna de Excel (A, B, C…): las hojas de la guía tienen pocas columnas. */
export function letraColumna(indice: number): string {
  return String.fromCharCode(65 + indice);
}

/**
 * Nombre recomendado: qué es y la fecha de hoy en Colombia, sin tildes ni espacios
 * («lista-2-2026-12-16.xlsx»). La lista va con su número si ya se eligió.
 */
export function nombreRecomendado(
  tipo: TipoImportacion,
  hoy: Date,
  numeroLista?: number | null,
): string {
  const fecha = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(hoy);
  const prefijo = tipo === 'LISTA' ? `lista-${numeroLista ?? 1}` : GUIAS[tipo].prefijo;
  return `${prefijo}-${fecha}.xlsx`;
}
