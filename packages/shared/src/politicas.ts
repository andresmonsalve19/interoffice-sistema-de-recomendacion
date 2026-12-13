/**
 * Políticas del catálogo (condiciones comerciales, garantía y advertencias de uso), copiadas
 * **literalmente** de la sección «Texto literal del PDF» de context/04, 05 y 06 (CLAUDE.md regla 6).
 * Las cita la herramienta `politicas` del asesor (tarea 5.2) y, más adelante, la cotización en
 * PDF. Se conservan los saltos de línea y los errores de origen.
 *
 * No se edita a mano: si cambia el catálogo, se actualiza primero el `context/` y luego esto.
 * `politicas.test.ts` exige que los fragmentos de cada tema, unidos con salto de línea, sean
 * exactamente el bloque literal de su archivo: ni una palabra de más ni de menos.
 */

export const TEMAS_POLITICA = ['CONDICIONES', 'GARANTIA', 'ADVERTENCIAS'] as const;
export type TemaPolitica = (typeof TEMAS_POLITICA)[number];

export const SUBTEMAS_POLITICA = {
  CONDICIONES: [
    'HORARIO',
    'COMPRAS',
    'TIEMPOS_DE_ENTREGA',
    'DESPACHO_BARRANQUILLA',
    'DESPACHO_OTRAS_CIUDADES',
    'PAGOS',
  ],
  GARANTIA: ['COBERTURA', 'LUGAR', 'EXCLUSIONES'],
  ADVERTENCIAS: [],
} as const satisfies Record<TemaPolitica, readonly string[]>;

export type SubtemaPolitica = (typeof SUBTEMAS_POLITICA)[TemaPolitica][number];

export interface Politica {
  /** El título del PDF. */
  titulo: string;
  /** Dónde está, para que el cliente lo pueda verificar. */
  fuente: string;
  /** El archivo del `context/` del que se copió (lo usa la prueba). */
  archivo: string;
  /** El texto en orden: con subtemas, uno por subtema; sin ellos, el texto entero. */
  fragmentos: readonly { subtema: SubtemaPolitica | null; texto: string }[];
}

export const POLITICAS: Readonly<Record<TemaPolitica, Politica>> = {
  CONDICIONES: {
    titulo: 'CONDICIONES COMERCIALES',
    fuente: 'Catálogo de productos (PDF), página 2',
    archivo: 'context/04-condiciones-comerciales.md',
    fragmentos: [
      {
        subtema: 'HORARIO',
        texto: `HORARIO DE ATENCION: LUNES A JUEVES 7:30AM A 12:00 Y 1:00 A 5:30PM
VIERNES 7:30AM A 12:00 Y 1:00 A 4:30 PM`,
      },
      {
        subtema: 'COMPRAS',
        texto: `PROCEDIMIENTO DE COMPRAS: Enviar orden de compra al correo electrónico
comercial@interoffice.com.co con copia a natali_abello@interoffice.com.co. Indicando:
cantidad, referencia, especificaciones y/o indicaciones del pedido y el despacho.`,
      },
      {
        subtema: 'TIEMPOS_DE_ENTREGA',
        texto: 'TIEMPOS DE ENTREGA: Sujeto a programación de despacho.',
      },
      {
        subtema: 'DESPACHO_BARRANQUILLA',
        texto: `DESPACHO DE MERCANCIA EN BARRANQUILLA: La mercancía será entregada en
nuestra bodega en Barranquilla, Calle 77 73-20 armado o empacado, de acuerdo a
solicitud del cliente. La persona que retire la mercancía es responsable de contar y
revisar lo entregado, al momento de la factura afirma que recibe lo ahí mencionado. No
se aceptan reclamos posteriores al despacho por faltantes de mercancía, error en
despacho o averías del producto entregado en buen estado.`,
      },
      {
        subtema: 'DESPACHO_OTRAS_CIUDADES',
        texto: `EN OTRAS CIUDADES: La mercancía será despachada por transportadora. Los fletes
deben ser cancelados contra entrega. Mercancía en cajas. Favor revisar la mercancía
una vez llegue, en caso de encontrar alguna anomalía favor indicarlo en la guía de
despacho y hacer registro fotográfico. Nota: NO se transporta mercancía sin empaque.`,
      },
      {
        subtema: 'PAGOS',
        texto: `PAGOS: Los pagos se pueden realizar en las siguientes cuentas: CUENTA CORRIENTE
BANCOLOMBIA #777-000034-51 a nombre de COMERCIALIZADORA INTEROFFICE
S.A.S CUENTA CORRIENTE. BANCO DE OCCIDENTE #816-81776-1 a nombre de
COMERCIALIZADORA INTEROFFICE S.A.S.
No se tienen en cuenta los pagos realizados en las cuentas de INTERTRADE SAS.
Una vez cancelado el total de la orden y se compruebe el ingreso del dinero al banco los
productos se pueden retirar de nuestras instalaciones. Por favor tener en cuenta que, para
pagos con transferencia solo empiezan a correr los días hábiles para la entrega, una vez se
comprueba el ingreso del dinero al banco.`,
      },
    ],
  },
  GARANTIA: {
    titulo: 'GARANTIA',
    fuente: 'Catálogo de productos (PDF), página 3',
    archivo: 'context/05-garantia.md',
    fragmentos: [
      {
        subtema: 'COBERTURA',
        texto: `Nuestra garantía consiste en el reemplazo o reparación de los componentes de la silla
que presenten problemas de calidad, la garantía comienza el día de la compra según
factura original. La garantía de nuestros productos es de 3 años por defecto de
fabricacion.`,
      },
      {
        subtema: 'LUGAR',
        texto: `Las garantías se realizan en nuestras instalaciones ubicadas en la Calle 77 73-20
Barranquilla. No enviamos personal a revisar garantías donde el cliente final. No
asumimos pagos de arreglos realizados por terceros a productos de Comercializadora
Interoffice.`,
      },
      {
        subtema: 'EXCLUSIONES',
        texto: `Esta garantía es válida bajo condiciones normales de uso y no cubre defectos y/o daños
causados por:
-Rodachinas: síntomas de uso en las siguientes superficies: húmedas, terrosas o
polvorientas (alto nivel de mugre), alfombrados espesos, superficies con pegantes o
químicos corrosivos, rodachinas que presenten hilos, tiras, cabellos enredados en su
sistema, reemplazo del pin metálico por otro objeto.
-Bases: bases con objetos ajenos al producto, introducidos en los orificios de encaje,
alteraciones en su forma (orificios de encaje de la base con la rodachina derretido y/o
deformado), exceso de peso recomendado, golpes con objetos contundentes.
-Columna neumática: columnas neumáticas que hayan sido desensambladas.
-Asiento o espaldar (internos): mal uso, exceso del peso recomendado, en caso de
taladrarse y/o intento de apertura de un orifico o introducción de un objeto ajeno al
producto.
-Asiento o espaldar: marcas de maltrato en asiento y/o espaldar (pisadas, signos de presión
por parte de otro objeto, cortes, rasgaduras).
-Tapicería: rayones, quemaduras, cortes, rotos, manchas, motas, rasgaduras.-Para todos
los componentes: golpes, abolladuras, hendiduras, rayones, quemaduras, cortes rotos,
manchas, signos de contacto con corrosivos y/o abrasivos, exceso de peso sugerido,
omisión de las recomendaciones y advertencias en este documento.`,
      },
    ],
  },
  ADVERTENCIAS: {
    titulo: 'ADVERTENCIAS DE USO',
    fuente: 'Catálogo de productos (PDF), página 4',
    archivo: 'context/06-advertencias-de-uso.md',
    fragmentos: [
      {
        subtema: null,
        texto: `1) Asegúrese que el producto haya sido bien ensamblado y ajustado antes de
comenzar a utilizarlo.
2) Solo debe sentarse (1) una persona a la vez.
3) No sobrepasar resistencia máxima de peso.
4) Revise periódicamente que los tornillos y conectores estén bien ajustados.
5) No pararse sobre la silla.
6) No utilizar como medio de transporte de objetos pesados.
7) No utilizar el producto sobre superficie rugosa, alfombra o lugar con suciedad
8) No utilizar elementos cortopunzantes que puedan afectar el producto
9) No bajar los espaldares AMARI, EVO y TREK hasta el borde del asiento.
10) En las sillas con brazos se recomienda usarlas a una altura que el escritorio no
raye los brazos.`,
      },
    ],
  },
};

/** Una cita lista para mostrar: el texto literal y de dónde sale. */
export interface CitaPolitica {
  tema: TemaPolitica;
  subtema: SubtemaPolitica | null;
  titulo: string;
  texto: string;
  fuente: string;
}

/**
 * El texto literal de un tema, entero o de un subtema. Devuelve `null` si el subtema no es de ese
 * tema (la herramienta lo trata como un error de la entrada).
 */
export function citarPolitica(
  tema: TemaPolitica,
  subtema?: SubtemaPolitica | null,
): CitaPolitica | null {
  const politica = POLITICAS[tema];
  const fragmentos = subtema
    ? politica.fragmentos.filter((f) => f.subtema === subtema)
    : politica.fragmentos;
  if (fragmentos.length === 0) return null;
  return {
    tema,
    subtema: subtema ?? null,
    titulo: politica.titulo,
    texto: fragmentos.map((f) => f.texto).join('\n'),
    fuente: politica.fuente,
  };
}
