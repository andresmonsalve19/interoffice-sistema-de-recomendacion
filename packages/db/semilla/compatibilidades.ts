/**
 * Compatibilidades parte → silla, transcritas de la tabla "Compatibilidades explícitas en las
 * fuentes" de context/13-mapeo-catalogo-lista.md. No se agrega ninguna que no esté allí
 * (context/12 A17), y no se expande a modelos que la tabla no nombra.
 *
 * - `partes`: referencias exactas de la lista de precios (context/data/listas-precios.csv).
 * - Destino, uno de dos:
 *   - `modelos`: nombres del catálogo (context/data/catalogo.csv); aplica a TODAS las variantes
 *     del modelo (p. ej. las 15 de EVO EJ-260);
 *   - `caracteristica`: sillas cuyo catálogo dice literalmente ese texto (p. ej. "Columna
 *     secretarial"), para las filas de context/13 que hablan de un tipo de silla y no de un modelo.
 * - `verificado`: true solo si la fuente lo dice para ESE modelo. Es false si context/13 lo marca
 *   ⚠️ o "inferido", y cuando una "línea X" o un tipo de silla se traduce a modelos concretos.
 *   Por eso NOVAISO (un modelo con ese nombre exacto) es verificado y los demás modelos de la
 *   "línea NOVAISO" o de la "línea ISOSCELES" (no existe un modelo "ISOSCELES" a secas) no.
 */
export type ReglaCompatibilidad = {
  partes: string[];
  fuente: string;
  verificado: boolean;
} & ({ modelos: string[]; caracteristica?: never } | { caracteristica: string; modelos?: never });

const KIT_ESPALDAR_EVO = ['INT-E-EVO', 'PL-E-EVO EJ-260/261', 'EXT-E-EVO'];
const KIT_ESPALDAR_TREK = ['INT-E-TREK', 'PL-E-TREK EJ-280-281', 'EXT-E-TREK'];
const KIT_ESPALDAR_AMARI = ['INT-E-AMARI', 'PL-E-AMARI', 'EXT-E-AMARI'];
const PIEZAS_ISO = [
  'EXT-E-ISO',
  'EXT-A-ISO',
  'MO-E-ISO',
  'MO-A-ISO',
  'TAP-E-ISO',
  'TAP-A-ISO',
  'KIT ISOSCELES',
];
/** "Línea ISOSCELES" en context/13: modelos del catálogo con ese nombre (expansión, sin verificar). */
const LINEA_ISOSCELES = [
  'ISOSCELES CONFORT',
  'ISOSCELES UNIVERSITARIA',
  'DC-ISOSCELES GIRATORIA',
  'ISOSCELES GIRATORIA SECRETARIAL',
];
/** "Línea NOVAISO" en context/13, sin los ZIBRA (tienen su propia carcasa). */
const LINEA_NOVAISO_OTROS = [
  'NOVAISO PP IMPORTADO',
  'NOVAISO UNIVERSITARIA',
  'DC-NOVAISO GIRATORIA',
  'NOVAISO GIRATORIA SECRETARIAL',
];
const CARCASAS_NOVA = [
  'E-NOVA',
  'A-NOVA',
  'PL-A-ISO-NG',
  'PL-E-ISO-NG',
  'PL-A-ISO-AZ',
  'PL-E-ISO-AZ',
];
const ADICIONALES = ['PRANNA', 'MURANO', 'SILVERTEX'];

export const REGLAS_COMPATIBILIDAD: readonly ReglaCompatibilidad[] = [
  {
    partes: [...KIT_ESPALDAR_EVO, 'EXT-A-5', 'MO-A-5', 'TAP-E-EVO 260/261'],
    modelos: ['EVO EJ-260'],
    fuente: 'context/13: catálogo y lista',
    verificado: true,
  },
  {
    partes: ['TAP-A-5'],
    modelos: ['EVO EJ-260'],
    fuente: 'context/13: inferido por el número "5"',
    verificado: false,
  },
  {
    partes: [...KIT_ESPALDAR_TREK, 'EXT-A-6', 'TAP-E-TREK 280-281'],
    modelos: ['TREK EJ-280'],
    fuente: 'context/13: catálogo y lista',
    verificado: true,
  },
  {
    partes: ['MO-A-6'],
    modelos: ['TREK EJ-280', 'AMARI'],
    fuente: 'context/13: catálogo',
    verificado: true,
  },
  {
    partes: ['EXT-A-6'],
    modelos: ['AMARI'],
    fuente: 'context/13: la lista dice TREK y AMARI; el catálogo solo TREK (context/12 A10)',
    verificado: false,
  },
  {
    partes: [...KIT_ESPALDAR_AMARI, 'TAP-E-AMARI'],
    modelos: ['AMARI', 'DC-AMARI'],
    fuente: 'context/13: catálogo y lista',
    verificado: true,
  },
  {
    partes: PIEZAS_ISO,
    modelos: LINEA_ISOSCELES,
    fuente: 'context/13: "línea ISOSCELES" (modelos por nombre, sin confirmar)',
    verificado: false,
  },
  {
    partes: ['ESP-ISOMALLA'],
    modelos: ['ISOMALLA'],
    fuente: 'context/13: catálogo',
    verificado: true,
  },
  {
    partes: CARCASAS_NOVA,
    modelos: ['NOVAISO'],
    fuente: 'context/13: catálogo',
    verificado: true,
  },
  {
    partes: CARCASAS_NOVA,
    modelos: LINEA_NOVAISO_OTROS,
    fuente: 'context/13: "línea NOVAISO" (modelos por nombre, sin confirmar)',
    verificado: false,
  },
  {
    partes: ['E-NOVA/ZIBRA (N)'],
    modelos: ['ZIBRA NOVAISO'],
    fuente: 'context/13: catálogo',
    verificado: true,
  },
  {
    partes: ['ESP.PIEL INT.', 'ASI.PIEL INT.'],
    modelos: ['DC-SKIN.B2', 'EJ-SKIN.B2'],
    fuente: 'context/13: inferido',
    verificado: false,
  },
  {
    partes: ['ASI.SKIN-SEAT', 'PL-REDONDO'],
    modelos: ['DC-SEAT SKIN'],
    fuente: 'context/13: lista ("no se vende solo")',
    verificado: true,
  },
  {
    partes: ADICIONALES,
    modelos: ['EVO EJ-260', 'TREK EJ-280', 'AMARI'],
    fuente: 'context/13: lista',
    verificado: true,
  },
  {
    partes: ['CN-50(120)'],
    caracteristica: 'Columna secretarial',
    fuente: 'context/13: catálogo ("sillas con columna secretarial")',
    verificado: false,
  },
  {
    partes: ['CN-50(260)'],
    caracteristica: 'Columna cajero',
    fuente: 'context/13: catálogo ("sillas con columna cajero")',
    verificado: false,
  },
  {
    partes: ADICIONALES,
    modelos: LINEA_ISOSCELES,
    fuente: 'context/13: lista dice "ISO" (modelos por nombre, sin confirmar)',
    verificado: false,
  },
];
