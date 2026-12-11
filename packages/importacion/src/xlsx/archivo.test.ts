import { crc32, deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  ArchivoInvalidoError,
  armarZip,
  extraerPartes,
  LIMITES_XLSX,
  prepararXlsx,
  revisarPartes,
} from './archivo.js';
import { letrasDeColumna } from './columnas.js';

interface Entrada {
  nombre: string;
  datos: string | Uint8Array;
  /** Comprimir con deflate (método 8). */
  comprimir?: boolean;
  /** Tamaño descomprimido declarado (por defecto, el real). */
  declarado?: number;
  /** CRC declarado (por defecto, el real). */
  crc?: number;
  /** Nombre en el encabezado local (por defecto, el mismo del directorio central). */
  nombreLocal?: string;
  /** Campo extra del directorio central: [id, ...bytes]. */
  extra?: [number, ...number[]];
  banderas?: number;
}

const ESPACIO = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

/** La raíz de una parte de SpreadsheetML con su espacio de nombres, como en Excel (si no trae uno). */
function conEspacio(xml: string): string {
  return xml.replace(
    /^<(worksheet|sst|workbook|styleSheet)(?![^>]*\sxmlns=)(?=[\s/>])/,
    `<$1 xmlns="${ESPACIO}"`,
  );
}

/**
 * Las filas y celdas sin número lo reciben en orden, como en Excel (la revisión lo exige); las
 * pruebas lo escriben solo cuando importa.
 */
function numerar(xml: string): string {
  let fila = 0;
  let columna = 0;
  return xml.replace(
    /<(row|c)\b([^>]*?)(\/?)>/g,
    (todo, nombre: string, atributos: string, fin: string) => {
      const r = /\sr="([^"]*)"/.exec(atributos)?.[1];
      if (nombre === 'row') {
        fila = r === undefined ? fila + 1 : Number(r);
        columna = 0;
        return r === undefined ? `<row r="${fila}"${atributos}${fin}>` : todo;
      }
      if (r !== undefined) return todo;
      return `<c r="${letrasDeColumna(++columna)}${fila}"${atributos}${fin}>`;
    },
  );
}

/** ZIP armado a mano para probar los casos que un ZIP "bien hecho" nunca tiene. */
function zip(
  entradas: Entrada[],
  opciones: { contar?: number; cola?: number[]; antesDelFin?: number[] } = {},
): Uint8Array {
  const bytes: number[] = [];
  const central: number[] = [];
  const u16 = (n: number) => [n & 0xff, (n >>> 8) & 0xff];
  const u32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
  const cod = new TextEncoder();
  for (const e of entradas) {
    const xml = (x: string) => (/^xl\/worksheets\/sheet\d+\.xml$/.test(e.nombre) ? numerar(x) : x);
    const plano = typeof e.datos === 'string' ? cod.encode(xml(conEspacio(e.datos))) : e.datos;
    const datos = e.comprimir ? deflateRawSync(plano) : plano;
    const metodo = e.comprimir ? 8 : 0;
    const crc = e.crc ?? crc32(plano) >>> 0;
    const declarado = e.declarado ?? plano.length;
    const nombre = [...cod.encode(e.nombre)];
    const nombreLocal = [...cod.encode(e.nombreLocal ?? e.nombre)];
    const extra = e.extra
      ? [...u16(e.extra[0]), ...u16(e.extra.length - 1), ...e.extra.slice(1)]
      : [];
    const desplazamiento = bytes.length;
    bytes.push(...u32(0x04034b50), ...u16(20), ...u16(e.banderas ?? 0), ...u16(metodo));
    bytes.push(...u32(0), ...u32(crc), ...u32(datos.length), ...u32(declarado));
    bytes.push(...u16(nombreLocal.length), ...u16(0), ...nombreLocal, ...datos);
    central.push(...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(e.banderas ?? 0));
    central.push(...u16(metodo), ...u32(0), ...u32(crc), ...u32(datos.length), ...u32(declarado));
    central.push(...u16(nombre.length), ...u16(extra.length), ...u16(0), ...u16(0), ...u16(0));
    central.push(...u32(0), ...u32(desplazamiento), ...nombre, ...extra);
  }
  const inicio = bytes.length;
  const total = opciones.contar ?? entradas.length;
  bytes.push(...central, ...(opciones.antesDelFin ?? []));
  bytes.push(...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(total), ...u16(total));
  bytes.push(...u32(central.length), ...u32(inicio), ...u16(0), ...(opciones.cola ?? []));
  return new Uint8Array(bytes);
}

const TIPOS = { nombre: '[Content_Types].xml', datos: '<Types/>' };
const LIBRO = { nombre: 'xl/workbook.xml', datos: '<workbook/>', comprimir: true };
const hoja = (xml: string) => ({ nombre: 'xl/worksheets/sheet1.xml', datos: xml, comprimir: true });

const RELACIONES = 'http://schemas.openxmlformats.org/package/2006/relationships';
const DOCUMENTO = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const SSML = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
const HOJA_VACIA = '<worksheet><sheetData/></worksheet>';

/** `<sheets>` de un libro con n hojas, cada una con su r:id. */
const hojasDelLibro = (n: number) =>
  `<sheets>${Array.from({ length: n }, (_, i) => `<sheet name="H${i + 1}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>`;

/**
 * Un libro como lo arma Excel: tipos de contenido, relaciones del paquete y del libro, y una
 * parte por hoja (`libro` debe declarar xmlns:r si nombra hojas).
 */
function libroCompleto(libro: string, hojas: readonly string[] = []): Entrada[] {
  const tipos =
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    `<Override PartName="/xl/workbook.xml" ContentType="${SSML}sheet.main+xml"/>` +
    hojas
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${SSML}worksheet+xml"/>`,
      )
      .join('') +
    '</Types>';
  const relacionesLibro = hojas
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="${DOCUMENTO}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    )
    .join('');
  return [
    { nombre: '[Content_Types].xml', datos: tipos },
    {
      nombre: '_rels/.rels',
      datos: `<Relationships xmlns="${RELACIONES}"><Relationship Id="rId1" Type="${DOCUMENTO}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    { nombre: 'xl/workbook.xml', datos: libro, comprimir: true },
    {
      nombre: 'xl/_rels/workbook.xml.rels',
      datos: `<Relationships xmlns="${RELACIONES}">${relacionesLibro}</Relationships>`,
    },
    ...hojas.map((xml, i) => ({
      nombre: `xl/worksheets/sheet${i + 1}.xml`,
      datos: xml,
      comprimir: true,
    })),
  ];
}

describe('extraerPartes y prepararXlsx', () => {
  it('acepta un libro mínimo y lo rearma con las mismas partes', () => {
    const archivo = zip(libroCompleto('<workbook/>'));
    const partes = extraerPartes(archivo);
    expect([...partes.keys()]).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
    ]);
    expect(new TextDecoder().decode(partes.get('xl/workbook.xml'))).toBe(conEspacio('<workbook/>'));
    const rearmado = extraerPartes(new Uint8Array(prepararXlsx(archivo)));
    expect(rearmado).toEqual(partes);
  });

  it.each<[string, Uint8Array, RegExp]>([
    ['vacío', new Uint8Array(), /vacío/],
    ['que no es ZIP (CSV)', new TextEncoder().encode('a,b\n1,2\n3,4\n5,6\n7,8\n9'), /No es un/],
    ['ZIP truncado', zip([TIPOS, LIBRO]).slice(0, 60), /dañado/],
    ['con bytes después del fin', zip([TIPOS, LIBRO], { cola: [0, 0] }), /dañado/],
    ['con partes fuera del conteo (T1/T4)', zip([TIPOS, LIBRO], { contar: 1 }), /dañado/],
    [
      'con ZIP64',
      zip([TIPOS, LIBRO], { antesDelFin: [0x50, 0x4b, 0x06, 0x07, ...Array<number>(16).fill(0)] }),
      /ZIP64/,
    ],
    [
      'con macros',
      zip([TIPOS, LIBRO, { nombre: 'xl/vbaProject.bin', datos: 'x' }]),
      /no se acepta/,
    ],
    [
      'con ActiveX',
      zip([TIPOS, LIBRO, { nombre: 'xl/activeX/activeX1.xml', datos: 'x' }]),
      /no se acepta/,
    ],
    [
      'con un objeto OLE incrustado',
      zip([TIPOS, LIBRO, { nombre: 'xl/embeddings/oleObject1.bin', datos: 'x' }]),
      /no se acepta/,
    ],
    [
      'con nombre local distinto al del directorio (T2)',
      zip([TIPOS, { ...LIBRO, nombreLocal: 'xl/vbaProject.bin' }]),
      /dañado/,
    ],
    [
      'con ruta Unicode alternativa (T3)',
      zip([TIPOS, { ...LIBRO, extra: [0x7075, 1, 0, 0, 0, 0] }]),
      /dañado/,
    ],
    [
      'con rutas que salen de la carpeta (T5)',
      zip([TIPOS, LIBRO, { nombre: 'xl/../xl/vbaProject.bin', datos: 'x' }]),
      /dañado/,
    ],
    [
      'con partes repetidas',
      zip([TIPOS, LIBRO, { ...LIBRO, nombre: 'XL/workbook.xml' }]),
      /parte repetida/,
    ],
    ['con CRC falso', zip([TIPOS, { ...LIBRO, crc: 1 }]), /dañado/],
    ['protegido con contraseña', zip([TIPOS, { ...LIBRO, banderas: 1 }]), /contraseña/],
    ['sin libro de Excel', zip([TIPOS]), /no es un libro/],
    [
      'con una carpeta que trae datos',
      zip([TIPOS, LIBRO, { nombre: 'xl/', datos: 'x' }]),
      /dañado/,
    ],
  ])('rechaza un archivo %s', (_, archivo, mensaje) => {
    expect(() => prepararXlsx(archivo)).toThrow(ArchivoInvalidoError);
    expect(() => prepararXlsx(archivo)).toThrow(mensaje);
  });

  it('rechaza archivos de más de 10 MB', () => {
    const grande = new Uint8Array(LIMITES_XLSX.bytesMaximos + 1);
    expect(() => prepararXlsx(grande)).toThrow(/10 MB/);
  });

  it('corta una bomba que miente sobre su tamaño sin descomprimirla entera', () => {
    // 50 MB de ceros comprimidos (~50 KB) que declaran 1000 bytes.
    const bomba = zip([
      TIPOS,
      { ...LIBRO, datos: new Uint8Array(50 * 1024 * 1024), declarado: 1000 },
    ]);
    expect(bomba.byteLength).toBeLessThan(200_000);
    expect(() => prepararXlsx(bomba)).toThrow(/dañado/);
  });

  it('rechaza contenido declarado por encima del máximo descomprimido', () => {
    const grande = zip([
      TIPOS,
      { ...LIBRO, declarado: LIMITES_XLSX.bytesDescomprimidosMaximos + 1 },
    ]);
    expect(() => prepararXlsx(grande)).toThrow(/demasiado grande/);
  });

  it('rechaza demasiadas partes', () => {
    expect(() =>
      prepararXlsx(zip([TIPOS, LIBRO]), { ...LIMITES_XLSX, entradasMaximas: 1 }),
    ).toThrow(/demasiadas partes/);
  });

  it('rechaza tipos de contenido de libros con macros', () => {
    const tipos = {
      ...TIPOS,
      datos: '<Types><Default ContentType="…macroEnabled.main+xml"/></Types>',
    };
    expect(() => prepararXlsx(zip([tipos, LIBRO]))).toThrow(/macros/);
  });
});

describe('revisarPartes: lo que exceljs expandiría en memoria', () => {
  const revisar = (xml: string, limites = LIMITES_XLSX) =>
    revisarPartes(extraerPartes(zip([TIPOS, LIBRO, hoja(xml)])), limites);
  const hojaXml = (cuerpo: string) => `<worksheet><sheetData/>${cuerpo}</worksheet>`;

  it('acepta las combinaciones normales y una selección de toda la hoja', () => {
    const xml = hojaXml(
      '<sheetViews><sheetView><selection sqref="A1:XFD1048576"/></sheetView></sheetViews>' +
        '<mergeCells count="2"><mergeCell ref="A3:N3"/><mergeCell ref="E110:E112"/></mergeCells>' +
        '<cols><col min="1" max="2" width="9"/><col min="3" max="16384" width="5"/></cols>',
    );
    expect(() => revisar(xml)).not.toThrow();
  });

  it.each([
    [
      'una combinación de toda la hoja',
      '<mergeCells><mergeCell ref="A1:XFD1048576"/></mergeCells>',
    ],
    ['una combinación de 200 000 celdas', '<mergeCells><mergeCell ref="A1:CV2000"/></mergeCells>'],
    [
      'una validación de datos de columna completa',
      '<dataValidations><dataValidation type="list" sqref="B1:B1048576"/></dataValidations>',
    ],
    ['un rango que no es de celdas', '<mergeCells><mergeCell ref="A:A"/></mergeCells>'],
    [
      'una combinación con prefijo de espacio de nombres',
      '<x:mergeCells><x:mergeCell ref="A1:XFD1048576"/></x:mergeCells>',
    ],
    ['un ancho de columnas hasta la 16 000 000', '<cols><col min="1" max="16000000"/></cols>'],
    ['una columna después de XFD', '<cols><col min="20000" max="20001"/></cols>'],
    ['una columna sin límites', '<cols><col width="9"/></cols>'],
    [
      'un ancho de columnas con un max señuelo dentro de otro atributo',
      `<cols><col xx=' min="1" max="2"' min="1" max="16000000" width="9"/></cols>`,
    ],
    [
      'una combinación con un ref señuelo dentro de otro atributo',
      `<mergeCells><mergeCell xx=' ref="F1"' ref="F1:XFD1048576"/></mergeCells>`,
    ],
    [
      'una validación con un sqref señuelo dentro de otro atributo',
      `<dataValidations><dataValidation xx=' sqref="A1"' sqref="A1:XFD1048576"/></dataValidations>`,
    ],
    ['un atributo repetido', '<mergeCells><mergeCell ref="A1" ref="A1:XFD1048576"/></mergeCells>'],
    ['XML mal formado', '<mergeCells><mergeCell ref="A1:B1"></mergeCells>'],
  ])('rechaza %s', (_, cuerpo) => {
    expect(() => revisar(hojaXml(cuerpo))).toThrow(ArchivoInvalidoError);
  });

  it('suma los topes de todas las hojas, también las ocultas', () => {
    // Cada hoja, sola, está justo en el tope de 100 000 celdas combinadas.
    const conCombinacion = (n: number) => ({
      nombre: `xl/worksheets/sheet${n}.xml`,
      datos: hojaXml('<mergeCells><mergeCell ref="A1:CV1000"/></mergeCells>'),
      comprimir: true,
    });
    expect(() =>
      revisarPartes(extraerPartes(zip([TIPOS, LIBRO, conCombinacion(1)])), LIMITES_XLSX),
    ).not.toThrow();
    expect(() =>
      revisarPartes(
        extraerPartes(zip([TIPOS, LIBRO, conCombinacion(1), conCombinacion(2)])),
        LIMITES_XLSX,
      ),
    ).toThrow(/demasiado contenido/);
  });

  it('rechaza más de 5 hojas', () => {
    const hojas = Array.from({ length: 6 }, (_, i) => ({
      nombre: `xl/worksheets/sheet${i + 1}.xml`,
      datos: hojaXml(''),
    }));
    expect(() => revisarPartes(extraerPartes(zip([TIPOS, LIBRO, ...hojas])), LIMITES_XLSX)).toThrow(
      /más de 5 hojas/,
    );
  });

  it('cuenta como elementos las etiquetas con nombres no ASCII', () => {
    const limites = { ...LIMITES_XLSX, elementosXmlMaximos: 10 };
    expect(() => revisar(hojaXml('<é/>'.repeat(5)), limites)).not.toThrow();
    expect(() => revisar(hojaXml('<é/>'.repeat(10)), limites)).toThrow(/demasiado contenido/);
  });

  it('rechaza demasiadas combinaciones', () => {
    const muchas = Array.from(
      { length: 1_001 },
      (_, i) => `<mergeCell ref="A${i + 1}:B${i + 1}"/>`,
    );
    expect(() => revisar(hojaXml(`<mergeCells>${muchas.join('')}</mergeCells>`))).toThrow(
      /demasiado contenido/,
    );
  });

  it('cuenta cada uso de un texto compartido contra el tope de texto (amplificación)', () => {
    // Un texto compartido largo usado por muchas celdas: pesa poco comprimido, pero exceljs y el
    // lector lo recorren una vez por celda.
    const limites = { ...LIMITES_XLSX, textoMaximo: 1_000 };
    const compartidos = {
      nombre: 'xl/sharedStrings.xml',
      datos: `<sst><si><t>${'a'.repeat(100)}</t></si></sst>`,
      comprimir: true,
    };
    const usos = (n: number) =>
      revisarPartes(
        extraerPartes(
          zip([
            TIPOS,
            LIBRO,
            compartidos,
            hoja(
              `<worksheet><sheetData><row>${'<c t="s"><v>0</v></c>'.repeat(n)}</row></sheetData></worksheet>`,
            ),
          ]),
        ),
        limites,
      );
    expect(() => usos(10)).not.toThrow();
    expect(() => usos(11)).toThrow(/demasiado contenido \(texto\)/);
  });

  it('rechaza un texto de más de 32 767 caracteres, compartido o en la celda', () => {
    const largo = 'a'.repeat(32_768);
    const compartidos = {
      nombre: 'xl/sharedStrings.xml',
      datos: `<sst><si><r><t>${largo.slice(0, 16_384)}</t></r><r><t>${largo.slice(16_384)}</t></r></si></sst>`,
      comprimir: true,
    };
    expect(() =>
      revisarPartes(
        extraerPartes(zip([TIPOS, LIBRO, compartidos, hoja(hojaXml(''))])),
        LIMITES_XLSX,
      ),
    ).toThrow(/más de 32767 caracteres/);
    expect(() =>
      revisar(
        `<worksheet><sheetData><row><c t="inlineStr"><is><t>${largo}</t></is></c></row></sheetData></worksheet>`,
      ),
    ).toThrow(/más de 32767 caracteres/);
    expect(() =>
      revisar(
        `<worksheet><sheetData><row><c t="inlineStr"><is><t>${largo.slice(1)}</t></is></c></row></sheetData></worksheet>`,
      ),
    ).not.toThrow();
  });

  describe('evasiones del tope de texto (auditoría A1-bis)', () => {
    const limites = { ...LIMITES_XLSX, textoMaximo: 1_000 };
    /** Once textos: del 0 al 9 de un carácter y el 10 de 100. */
    const compartidos = {
      nombre: 'xl/sharedStrings.xml',
      datos: `<sst>${'<si><t>x</t></si>'.repeat(10)}<si><t>${'a'.repeat(100)}</t></si></sst>`,
      comprimir: true,
    };
    const conCeldas =
      (celda: string, veces: number, otras = compartidos) =>
      () =>
        revisarPartes(
          extraerPartes(
            zip([
              TIPOS,
              LIBRO,
              otras,
              hoja(
                `<worksheet><sheetData><row>${celda.repeat(veces)}</row></sheetData></worksheet>`,
              ),
            ]),
          ),
          limites,
        );

    it('a) el número de texto compartido es un solo <v> limpio que existe', () => {
      expect(conCeldas('<c t="s"><v>10</v></c>', 10)).not.toThrow();
      expect(conCeldas('<c t="s"><v>10</v></c>', 11)).toThrow(/demasiado contenido \(texto\)/);
      // exceljs junta el texto de la celda y le aplica parseInt: "1"+"0" = 10, "0.5" = 0…
      const raros = ['<v>1</v><v>0</v>', '<t>10</t>', '<v>0.5</v>', '<v>0x</v>', '<v>10a</v>'];
      for (const raro of [...raros, '<v> </v>', '<v> 1</v>', '<v>99</v>', '<v>1<x/></v>', '0']) {
        expect(conCeldas(`<c t="s">${raro}</c>`, 1), raro).toThrow(ArchivoInvalidoError);
      }
    });

    it('M-2: rechaza celdas con dos valores, que Excel y exceljs leen distinto (ronda 3)', () => {
      const dobles = [
        // Excel muestra el texto 1 (o el número 250000); exceljs lee 10, el correo + sufijo o 25000.
        '<c t="s"><v>1</v><is><t>0</t></is></c>',
        '<c t="str"><v>ana@cliente.test</v><is><t>.evil.test</t></is></c>',
        '<c><v>250000</v><is><t>e-1</t></is></c>',
        '<c t="inlineStr"><v>1</v><is><t>x</t></is></c>',
        '<c><is><t>x</t></is></c>',
        '<c><v>1</v><f>A1</f></c>',
        '<c><extLst><t>1</t></extLst></c>',
        '<c t="inlineStr"><is><r><rPr><t>x</t></rPr></r></is></c>',
      ];
      for (const celda of dobles) expect(conCeldas(celda, 1), celda).toThrow(/dañado/);
      const bien = [
        '<c t="inlineStr"><is><r><rPr><b/></rPr><t>ok</t></r></is></c>',
        '<c><f>A1</f><v>3</v></c>',
        '<c r="A1" s="1"/>',
      ];
      for (const celda of bien) expect(conCeldas(celda, 1), celda).not.toThrow();
    });

    it('B-3: los textos compartidos tienen la estructura de ECMA-376 (ronda 3)', () => {
      const sst = (cuerpo: string) => ({ ...compartidos, datos: `<sst>${cuerpo}</sst>` });
      const malos = [
        '<si><t>a<si/>b</t></si>',
        '<si>suelto</si>',
        '<si><t>a</t></si><t>b</t>',
        '<si><r><rPr><t>x</t></rPr></r></si>',
      ];
      for (const cuerpo of malos) {
        expect(conCeldas('<c t="s"><v>0</v></c>', 1, sst(cuerpo)), cuerpo).toThrow(/dañado/);
      }
      const formato =
        '<si><r><rPr><b/></rPr><t>a</t></r><rPh sb="0" eb="1"><t>x</t></rPh><phoneticPr fontId="1"/></si>';
      expect(conCeldas('<c t="s"><v>0</v></c>', 1, sst(formato))).not.toThrow();
      // Texto suelto o un elemento dentro de <v>: exceljs pegaría lo que sigue al valor.
      expect(conCeldas('<c r="H2"><v>0<x/></v></c>', 1)).toThrow(/dañado/);
      expect(conCeldas('<c t="s">0</c>', 1)).toThrow(/dañado/);
    });

    it('b) cuenta los tramos con formato aunque estén vacíos, con tope por texto', () => {
      const vacios = (n: number) => ({
        ...compartidos,
        datos: `<sst><si>${'<r><t></t></r>'.repeat(n)}</si></sst>`,
      });
      expect(conCeldas('<c t="s"><v>0</v></c>', 5, vacios(200))).not.toThrow();
      expect(conCeldas('<c t="s"><v>0</v></c>', 6, vacios(200))).toThrow(/demasiado contenido/);
      expect(conCeldas('<c t="s"><v>0</v></c>', 1, vacios(257))).toThrow(/texto con formato/);
      expect(conCeldas(`<c t="inlineStr"><is>${'<r><t/></r>'.repeat(257)}</is></c>`, 1)).toThrow(
        /texto con formato/,
      );
    });

    it('d) el tope de 32 767 es de la celda entera, no de cada <t>', () => {
      const mitad = 'a'.repeat(20_000);
      expect(
        conCeldas(`<c t="inlineStr"><is><r><t>${mitad}</t></r><r><t>${mitad}</t></r></is></c>`, 1),
      ).toThrow(/más de 32767 caracteres/);
    });
  });

  it('rechaza filas o columnas ocultas por defecto (ronda 3)', () => {
    const formato = (atributos: string) =>
      `<worksheet><sheetFormatPr defaultRowHeight="15" ${atributos}/><sheetData/></worksheet>`;
    expect(() => revisar(formato('defaultColWidth="8.43"'))).not.toThrow();
    const ocultas = ['zeroHeight="1"', 'zeroHeight="true"', 'defaultColWidth="0"'];
    // Cuarta ronda: medidas que no son números y la columna base.
    for (const oculta of [...ocultas, 'defaultColWidth="abc"', 'baseColWidth="0"']) {
      expect(() => revisar(formato(oculta)), oculta).toThrow(/ocultas por defecto/);
    }
    expect(() =>
      revisar('<worksheet><sheetFormatPr defaultRowHeight="0.5"/><sheetData/></worksheet>'),
    ).toThrow(/ocultas por defecto/);
  });

  it('rechaza una hoja que oculta los ceros (showZeros, tarea 2.7)', () => {
    // Un stock 0 se vería vacío en Excel y se importaría 0.
    const vista = (atributos: string) =>
      `<worksheet><sheetViews><sheetView workbookViewId="0" ${atributos}/></sheetViews><sheetData/></worksheet>`;
    expect(() => revisar(vista(''))).not.toThrow();
    expect(() => revisar(vista('showZeros="1"'))).not.toThrow();
    expect(() => revisar(vista('showZeros="true"'))).not.toThrow();
    for (const oculta of ['showZeros="0"', 'showZeros="false"']) {
      expect(() => revisar(vista(oculta)), oculta).toThrow(/oculta los ceros/);
    }
    expect(() => revisar(vista('showZeros=" 0"'))).toThrow(/atributo/);
  });

  it('con sinFormulas rechaza cualquier <f>, sin repetir referencias raras', () => {
    const conFormula = (referencia: string) =>
      zip(
        libroCompleto(`<workbook xmlns:r="${DOCUMENTO}">${hojasDelLibro(1)}</workbook>`, [
          `<worksheet><sheetData><row r="2"><c r="${referencia}" t="str"><f>H2</f><v>x</v></c></row></sheetData></worksheet>`,
        ]),
      );
    expect(() => prepararXlsx(conFormula('F2'))).not.toThrow();
    expect(() => prepararXlsx(conFormula('F2'), LIMITES_XLSX, { sinFormulas: true })).toThrow(
      'La celda F2 tiene una fórmula: copie los datos y péguelos como solo valores.',
    );
    // Una referencia rara se rechaza antes, sin repetirla.
    expect(() =>
      prepararXlsx(conFormula('Ana Pérez'), LIMITES_XLSX, { sinFormulas: true }),
    ).toThrow('El archivo .xlsx está dañado o no es válido (celda).');
  });

  it('rechaza filas o celdas por encima del límite', () => {
    const limites = { ...LIMITES_XLSX, filasMaximas: 3, celdasMaximas: 4 };
    const filas = (n: number) =>
      `<worksheet><sheetData>${'<row><c/></row>'.repeat(n)}</sheetData></worksheet>`;
    expect(() => revisar(filas(3), limites)).not.toThrow();
    expect(() => revisar(filas(4), limites)).toThrow(/más de 3 filas/);
    expect(() =>
      revisar('<worksheet><sheetData><row r="1048576"><c/></row></sheetData></worksheet>'),
    ).toThrow(/más de 5000 filas/);
    expect(() =>
      revisar(
        `<worksheet><sheetData><row>${'<c/>'.repeat(5)}</row></sheetData></worksheet>`,
        limites,
      ),
    ).toThrow(/celdas/);
  });
});

describe('prepararXlsx: nombres definidos', () => {
  /** El libro con una hoja vacía por cada <sheet>. */
  const libroCon = (xml: string) =>
    zip(
      libroCompleto(
        xml,
        Array.from(xml.matchAll(/<sheet /g), () => HOJA_VACIA),
      ),
    );
  const libroFinal = (archivo: Uint8Array) =>
    new TextDecoder().decode(
      extraerPartes(new Uint8Array(prepararXlsx(archivo))).get('xl/workbook.xml'),
    );

  it('quita los nombres definidos, que exceljs expandiría celda por celda', () => {
    const xml =
      `<workbook xmlns:r="${DOCUMENTO}">${hojasDelLibro(1)}<definedNames>` +
      '<definedName name="_xlnm.Print_Area">\'H1\'!$A$1:$XFD$1048576</definedName>' +
      '</definedNames><calcPr/></workbook>';
    expect(libroFinal(libroCon(xml))).toBe(
      conEspacio(`<workbook xmlns:r="${DOCUMENTO}">${hojasDelLibro(1)}<calcPr/></workbook>`),
    );
    expect(libroFinal(libroCon('<workbook><definedNames/></workbook>'))).toBe(
      conEspacio('<workbook></workbook>'),
    );
    // Con prefijo, exceljs no los reconoce y Excel sí: se rechaza antes de limpiar.
    expect(() =>
      prepararXlsx(
        libroCon(
          `<workbook xmlns="${ESPACIO}" xmlns:x="${ESPACIO}"><x:definedNames>` +
            '<x:definedName name="x">A1:XFD1048576</x:definedName></x:definedNames></workbook>',
        ),
      ),
    ).toThrow(/espacio de nombres/);
  });

  it('rechaza un nombre definido que la limpieza no alcanza', () => {
    expect(() =>
      prepararXlsx(
        libroCon(
          '<workbook><definedNames><!-- </definedNames> -->' +
            '<definedName name="x">A1:XFD1048576</definedName></definedNames></workbook>',
        ),
      ),
    ).toThrow(ArchivoInvalidoError);
  });

  it('rechaza un comentario que engaña la limpieza y deja otra hoja (auditoría de la 2.7)', () => {
    // Excel mostraría la hoja rId1; la regex dejaba vivo el <sheets> del comentario.
    const engano = (relleno: string) =>
      `<workbook xmlns:r="${DOCUMENTO}">${hojasDelLibro(2).replace('<sheet ', '<sheet state="hidden" ')}` +
      `<definedNames>${relleno}</definedNames></workbook>`;
    const oculto = `<sheets><sheet name="H2" sheetId="2" r:id="rId2"/></sheets>`;
    expect(() =>
      prepararXlsx(libroCon(engano(`<!-- </definedNames> ${oculto} <definedNames> -->`))),
    ).toThrow(/\(XML\)/);
    expect(() =>
      prepararXlsx(libroCon(engano(`<?pi </definedNames> ${oculto} <definedNames> ?>`))),
    ).toThrow(/\(XML\)/);
  });

  it('rechaza la limpieza que se lleva algo más que los nombres definidos', () => {
    // El ">" del atributo corta la regex, que se lleva el <calcPr> hasta el siguiente cierre.
    const xml =
      `<workbook xmlns:r="${DOCUMENTO}">${hojasDelLibro(1)}<definedNames x=">"/><calcPr/>` +
      '<definedNames></definedNames></workbook>';
    expect(() => prepararXlsx(libroCon(xml))).toThrow(/nombres definidos/);
  });

  it('rechaza comentarios en las partes de SpreadsheetML', () => {
    expect(() =>
      prepararXlsx(
        libroCon(`<workbook xmlns:r="${DOCUMENTO}">${hojasDelLibro(1)}<!-- x --></workbook>`),
      ),
    ).toThrow(/\(XML\)/);
  });

  it('rechaza un nombre definido suelto', () => {
    expect(() =>
      prepararXlsx(
        libroCon('<workbook><definedName name="x">A1:XFD1048576</definedName></workbook>'),
      ),
    ).toThrow(ArchivoInvalidoError);
  });
});

describe('armarZip', () => {
  it('produce un ZIP que pasa la misma revisión', () => {
    const partes = new Map([
      ['[Content_Types].xml', new TextEncoder().encode('<Types/>')],
      ['xl/workbook.xml', new TextEncoder().encode('<workbook/>')],
    ]);
    expect(extraerPartes(new Uint8Array(armarZip(partes)))).toEqual(partes);
  });
});

describe('revisarPartes: lo que Excel y exceljs leen distinto (ronda 4)', () => {
  const MCE = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
  const AJENO = 'urn:ajeno';
  const revisar =
    (xmlHoja: string, partes: { sst?: string; libro?: string; estilos?: string } = {}) =>
    () =>
      revisarPartes(
        extraerPartes(
          zip([
            TIPOS,
            { nombre: 'xl/workbook.xml', datos: partes.libro ?? '<workbook/>', comprimir: true },
            {
              nombre: 'xl/sharedStrings.xml',
              datos: `<sst>${partes.sst ?? '<si><t>a</t></si>'}</sst>`,
              comprimir: true,
            },
            ...(partes.estilos
              ? [{ nombre: 'xl/styles.xml', datos: partes.estilos, comprimir: true }]
              : []),
            hoja(xmlHoja),
          ]),
        ),
        LIMITES_XLSX,
      );
  const datos = (filas: string) => `<worksheet><sheetData>${filas}</sheetData></worksheet>`;
  const compartido = datos('<row><c t="s"><v>0</v></c></row>');

  it('rechaza el CDATA, que exceljs descarta y Excel lee', () => {
    expect(revisar(datos('<row><c><v>25<![CDATA[0000]]></v></c></row>'))).toThrow(/dañado/);
    expect(revisar(compartido, { sst: '<si><t>a@b.co<![CDATA[.x.co]]></t></si>' })).toThrow(
      /dañado/,
    );
    expect(revisar(compartido)).not.toThrow();
  });

  it('los elementos van sin prefijo si y solo si son de SpreadsheetML', () => {
    const malos = [
      `<worksheet xmlns="${ESPACIO}" xmlns:x="${ESPACIO}"><sheetData><row><c><x:v>1</x:v></c></row></sheetData></worksheet>`,
      datos(`<row xmlns="${AJENO}"><c><v>1</v></c></row>`),
      `<worksheet><sheetData/><sheetData xmlns="${AJENO}"><row><c><v>9</v></c></row></sheetData></worksheet>`,
      `<worksheet xmlns="${AJENO}"><sheetData/></worksheet>`,
      // Prefijo sin declarar: Excel no lo abre.
      datos('<row><c><y:v>1</y:v></c></row>'),
    ];
    for (const xml of malos) expect(revisar(xml), xml).toThrow(/dañado/);
    const fantasma = `<si xmlns="${AJENO}"><t>x</t></si><si><t>a</t></si>`;
    expect(revisar(compartido, { sst: fantasma })).toThrow(/dañado/);
  });

  it('rechaza elementos de SpreadsheetML dentro de mc:AlternateContent', () => {
    const alternativa =
      `<worksheet xmlns:mc="${MCE}"><mc:AlternateContent><mc:Choice Requires="x14"><sheetData/>` +
      '</mc:Choice><mc:Fallback><sheetData><row><c><v>9</v></c></row></sheetData></mc:Fallback>' +
      '</mc:AlternateContent></worksheet>';
    expect(revisar(alternativa)).toThrow(/contenido alternativo/);
    // Como el workbook.xml de Excel: la ruta del archivo, en otro espacio de nombres.
    const libro =
      `<workbook xmlns:mc="${MCE}"><mc:AlternateContent><mc:Choice Requires="x15">` +
      '<x15ac:absPath xmlns:x15ac="urn:x15ac" url="C:\\"/></mc:Choice></mc:AlternateContent>' +
      '<sheets><sheet name="H" sheetId="1"/></sheets></workbook>';
    expect(revisar(datos(''), { libro })).not.toThrow();
  });

  it('cada elemento que lee exceljs va en su lugar y, si corresponde, una sola vez', () => {
    const malos = [
      '<worksheet><sheetData/><sheetData><row><c><v>9</v></c></row></sheetData></worksheet>',
      '<worksheet><extLst><ext uri="x"><sheetData/></ext></extLst></worksheet>',
      '<worksheet><sheetData/><mergeCells/><mergeCells/></worksheet>',
      '<worksheet><sheetData/><foo><mergeCell ref="A1:B1"/></foo></worksheet>',
    ];
    for (const xml of malos) expect(revisar(xml), xml).toThrow(/dañado/);
    const libros = [
      '<workbook><sheets/><sheets/></workbook>',
      '<workbook><extLst><ext><sheet name="x"/></ext></extLst></workbook>',
    ];
    for (const libro of libros) expect(revisar(datos(''), { libro }), libro).toThrow(/dañado/);
    const formato = '<numFmt numFmtId="164" formatCode="0"/>';
    expect(
      revisar(datos(''), {
        estilos: `<styleSheet><numFmts/><extLst><ext><numFmts>${formato}</numFmts></ext></extLst></styleSheet>`,
      }),
    ).toThrow(/dañado/);
    expect(
      revisar(datos(''), {
        estilos: `<styleSheet><numFmts>${formato}</numFmts><dxfs><dxf>${formato}</dxf></dxfs></styleSheet>`,
      }),
    ).not.toThrow();
  });

  it('sin extLst ni tramos fonéticos en filas, celdas o textos en línea (cierres que exceljs no conoce)', () => {
    const malos = [
      '<row><extLst><ext uri="x"><y/></ext></extLst><c><v>1</v></c></row>',
      '<row><c><v>1</v><extLst/></c></row>',
      '<row><c t="inlineStr"><is><t>1</t><rPh><t>9</t></rPh></is></c></row>',
      '<row><c t="inlineStr"><is><t>1</t><phoneticPr fontId="1"/></is></c></row>',
      '<row><c t="inlineStr"><is><r><rPr><b><x/></b></rPr><t>1</t></r></is></c></row>',
    ];
    for (const filas of malos) expect(revisar(datos(filas)), filas).toThrow(/dañado/);
  });

  it('los textos son un <t> o varios <r>, no los dos (exceljs se queda con el último)', () => {
    const malos = [
      '<si><t>a</t><t>b</t></si>',
      '<si><r><t>a</t></r><t>b</t></si>',
      '<si><t>a</t><r><t>b</t></r></si>',
      '<si><r><t>a</t><t>b</t></r></si>',
    ];
    for (const sst of malos) expect(revisar(compartido, { sst }), sst).toThrow(/dañado/);
    const tramos = '<si><r><t>a</t></r><r><rPr><i/><b/></rPr><t>b</t></r></si>';
    expect(revisar(compartido, { sst: tramos })).not.toThrow();
  });

  it('el tipo de la celda es uno de Excel y su valor es el que Excel muestra', () => {
    const malos = [
      '<c t="d"><v>2584-06-21</v></c>',
      '<c t="x"><v>1</v></c>',
      '<c><v>2584-06-21</v></c>',
      '<c t="n"><v>0x10</v></c>',
      '<c><v> 1</v></c>',
      '<c t="b"><v>2</v></c>',
      '<c t="str"><v>a&amp;amp;b</v></c>',
    ];
    for (const celda of malos) {
      expect(revisar(datos(`<row>${celda}</row>`)), celda).toThrow(/dañado/);
    }
    const bien = [
      '<c><v>-1.5E-3</v></c>',
      '<c t="n"><v>250000</v></c>',
      '<c t="b"><v>1</v></c>',
      '<c t="e"><v>#N/A</v></c>',
      '<c t="str"><f>A1</f><v>x</v></c>',
      '<c s="1"/>',
    ];
    for (const celda of bien) {
      expect(revisar(datos(`<row>${celda}</row>`)), celda).not.toThrow();
    }
  });
});

describe('prepararXlsx: lo que Excel abre por relaciones, tipos y estilos (ronda 5)', () => {
  const LIBRO_UNA_HOJA = `<workbook xmlns:r="${DOCUMENTO}">${hojasDelLibro(1)}</workbook>`;
  const ESTILOS =
    '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="0"/></numFmts>' +
    '<cellStyleXfs><xf numFmtId="0"/></cellStyleXfs>' +
    '<cellXfs><xf numFmtId="0" xfId="0"/><xf numFmtId="164" xfId="0" applyNumberFormat="1"/></cellXfs>' +
    '</styleSheet>';
  /** Un libro de una hoja con estilos, como lo arma Excel. */
  const base = (hojaXml = HOJA_VACIA, estilos = ESTILOS): Entrada[] => {
    const partes = libroCompleto(LIBRO_UNA_HOJA, [hojaXml]);
    return [
      ...cambiar(partes, {
        '[Content_Types].xml': (x) =>
          x.replace(
            '</Types>',
            `<Override PartName="/xl/styles.xml" ContentType="${SSML}styles+xml"/></Types>`,
          ),
        'xl/_rels/workbook.xml.rels': (x) =>
          x.replace(
            '</Relationships>',
            `<Relationship Id="rId9" Type="${DOCUMENTO}/styles" Target="styles.xml"/></Relationships>`,
          ),
      }),
      { nombre: 'xl/styles.xml', datos: estilos, comprimir: true },
    ];
  };
  function cambiar(partes: Entrada[], cambios: Record<string, (xml: string) => string>): Entrada[] {
    return partes.map((p) => {
      const cambio = cambios[p.nombre];
      if (!cambio) return p;
      const nuevo = cambio(p.datos as string);
      if (nuevo === p.datos) throw new Error(`el cambio no tocó ${p.nombre}`);
      return { ...p, datos: nuevo };
    });
  }
  const revisar = (partes: Entrada[]) => () => prepararXlsx(zip(partes));
  const relacionesLibro = (cambio: (x: string) => string) =>
    revisar(cambiar(base(), { 'xl/_rels/workbook.xml.rels': cambio }));
  const ITEM = { nombre: 'customXml/item1.xml', datos: '<x/>' };

  it('acepta el libro canónico', () => {
    expect(revisar(base())).not.toThrow();
  });

  it('cada relación del libro apunta a su parte de nombre fijo', () => {
    const hoja = 'Target="worksheets/sheet1.xml"';
    for (const otra of [
      '../xl/worksheets/sheet1.xml',
      'worksheets/SHEET1.xml',
      './worksheets/sheet1.xml',
      'worksheets/sheet%31.xml',
      '/xl/../worksheets/sheet1.xml',
    ]) {
      expect(
        relacionesLibro((x) => x.replace(hoja, `Target="${otra}"`)),
        otra,
      ).toThrow(/relaciones/);
    }
    // Los textos compartidos en otra parte (Excel los lee de allí, exceljs de sharedStrings.xml).
    const alterno = cambiar(base(), {
      'xl/_rels/workbook.xml.rels': (x) =>
        x.replace(
          '</Relationships>',
          `<Relationship Id="rId8" Type="${DOCUMENTO}/sharedStrings" Target="../customXml/item1.xml"/></Relationships>`,
        ),
    });
    expect(revisar([...alterno, ITEM])).toThrow(/relaciones/);
    expect(
      relacionesLibro((x) =>
        x.replace('Target="styles.xml"', 'Target="styles.xml" TargetMode="External"'),
      ),
    ).toThrow(/relaciones/);
    // La ruta absoluta, como la escribe openpyxl, es la misma parte (ronda 6).
    expect(
      relacionesLibro((x) => x.replace(hoja, 'Target="/xl/worksheets/sheet1.xml"')),
    ).not.toThrow();
    // Estilos sin relación: Excel no los lee y exceljs sí (ronda 6).
    expect(relacionesLibro((x) => x.replace(/<Relationship [^>]*styles\.xml"\/>/, ''))).toThrow(
      /relaciones/,
    );
    expect(
      relacionesLibro((x) => x.replace(`${DOCUMENTO}/styles`, `${DOCUMENTO}/chartsheet`)),
    ).toThrow(/relaciones/);
    // Una hoja que el libro no nombra.
    expect(revisar([...base(), { nombre: 'xl/worksheets/sheet2.xml', datos: HOJA_VACIA }])).toThrow(
      /relaciones|tipos/,
    );
    expect(revisar(base().filter((p) => p.nombre !== 'xl/_rels/workbook.xml.rels'))).toThrow(
      /relaciones/,
    );
  });

  it('el libro es xl/workbook.xml, con una sola relación officeDocument', () => {
    const paquete = (cambio: (x: string) => string, extra: Entrada[] = []) =>
      revisar([...cambiar(base(), { '_rels/.rels': cambio }), ...extra]);
    expect(
      paquete((x) => x.replace('Target="xl/workbook.xml"', 'Target="customXml/item1.xml"'), [ITEM]),
    ).toThrow(/relaciones/);
    expect(
      paquete((x) =>
        x.replace(
          '</Relationships>',
          `<Relationship Id="rId2" Type="${DOCUMENTO}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
        ),
      ),
    ).toThrow(/relaciones/);
    expect(
      paquete((x) =>
        x
          .replace('<Relationship ', '<Relationship x="1" ')
          .replace('Id="rId1"', 'Id="rId1" Id2="a"'),
      ),
    ).not.toThrow();
  });

  it('cada <sheet> usa r:id del espacio de relaciones, una vez por hoja', () => {
    const libro = (xml: string) => revisar(cambiar(base(), { 'xl/workbook.xml': () => xml }));
    const MCE = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
    expect(
      libro(
        `<workbook xmlns:r="urn:ajeno" xmlns:q="${DOCUMENTO}" xmlns:mc="${MCE}" mc:Ignorable="r"><sheets><sheet name="H" sheetId="1" r:id="rId1" q:id="rId1"/></sheets></workbook>`,
      ),
    ).toThrow(/hojas del libro/);
    expect(
      libro(
        `<workbook xmlns:q="${DOCUMENTO}"><sheets><sheet name="H" sheetId="1" q:id="rId1"/></sheets></workbook>`,
      ),
    ).toThrow(/hojas del libro/);
    expect(
      libro(
        `<workbook xmlns:r="${DOCUMENTO}"><sheets><sheet name="H" sheetId="1" r:id="rId1"/><sheet name="I" sheetId="2" r:id="rId1"/></sheets></workbook>`,
      ),
    ).toThrow(/hojas del libro/);
    expect(libro(`<workbook xmlns:r="${DOCUMENTO}"><sheets/></workbook>`)).toThrow(
      /hojas del libro/,
    );
  });

  it('los tipos de contenido declaran las partes que se leen, y ningún otro libro u hoja', () => {
    const tipos = (cambio: (x: string) => string) =>
      revisar(cambiar(base(), { '[Content_Types].xml': cambio }));
    expect(
      tipos((x) =>
        x.replace('ContentType="application/xml"', `ContentType="${SSML}worksheet+xml"`),
      ),
    ).toThrow(/tipos/);
    expect(tipos((x) => x.replace(/<Override PartName="\/xl\/worksheets[^>]*>/, ''))).toThrow(
      /tipos/,
    );
    expect(
      tipos((x) =>
        x.replace(
          '</Types>',
          `<Override PartName="/XL/workbook.xml" ContentType="${SSML}sheet.main+xml"/></Types>`,
        ),
      ),
    ).toThrow(/tipos/);
    expect(
      tipos((x) =>
        x.replace(
          '</Types>',
          `<Override PartName="/customXml/item1.xml" ContentType="${SSML}chartsheet+xml"/></Types>`,
        ),
      ),
    ).toThrow(/tipos/);
    expect(tipos((x) => x.replace('<Types xmlns', '<Types xmlns:t="urn:t" xmlns'))).not.toThrow();
  });

  it('el estilo Normal es General, y cada formato es conocido, único y explícito', () => {
    const conEstilos = (estilos: string, hojaXml = HOJA_VACIA) => revisar(base(hojaXml, estilos));
    expect(
      conEstilos(ESTILOS.replace('<xf numFmtId="0" xfId="0"/>', '<xf numFmtId="164" xfId="0"/>')),
    ).toThrow('El estilo Normal del libro tiene un formato de número: devuélvalo a General.');
    expect(
      conEstilos(
        ESTILOS.replace('<cellStyleXfs><xf numFmtId="0"/>', '<cellStyleXfs><xf numFmtId="3"/>'),
      ),
    ).toThrow(/estilo Normal/);
    const malos = [
      // Un <xf> escondido en el <ext> de otro: exceljs se queda con el de adentro.
      ESTILOS.replace(
        'applyNumberFormat="1"/>',
        'applyNumberFormat="1"><extLst><ext uri="x"><xf numFmtId="0"/></ext></extLst></xf>',
      ),
      ESTILOS.replace(
        '</numFmts>',
        '<numFmt numFmtId="164" formatCode="&quot;250.000&quot;"/></numFmts>',
      ),
      ESTILOS.replace('numFmtId="164" xfId', 'numFmtId="5" xfId'),
      ESTILOS.replace('numFmtId="164" xfId', 'numFmtId="165" xfId'),
      ESTILOS.replace(' applyNumberFormat="1"', ''),
      ESTILOS.replace('numFmtId="164" xfId="0"', 'numFmtId="164" xfId="7"'),
    ];
    for (const estilos of malos) expect(conEstilos(estilos), estilos).toThrow(/dañado/);
    const celda = (s: string) =>
      `<worksheet><sheetData><row><c s="${s}"><v>1</v></c></row></sheetData></worksheet>`;
    expect(conEstilos(ESTILOS, celda('1'))).not.toThrow();
    for (const s of ['2', 'x', '-1'])
      expect(conEstilos(ESTILOS, celda(s)), s).toThrow(/estilo de celda/);
  });

  it('números de estilo sin ceros a la izquierda, sin redefinir integrados ni escapar dígitos (ronda 6)', () => {
    const conEstilos = (estilos: string, hojaXml = HOJA_VACIA) => revisar(base(hojaXml, estilos));
    const malos = [
      // "0164" es 164 para exceljs y Excel: un formato repetido.
      ESTILOS.replace(
        '</numFmts>',
        '<numFmt numFmtId="0164" formatCode="&quot;250.000&quot;"/></numFmts>',
      ),
      ESTILOS.replace('</numFmts>', '<numFmt numFmtId="0" formatCode="&quot;x&quot;"/></numFmts>'),
      ESTILOS.replace('formatCode="0"', 'formatCode="#,##0\\.\\0\\0\\0"'),
      ESTILOS.replace('formatCode="0"', 'formatCode="\\@"'),
      ESTILOS.replace('<xf numFmtId="164" xfId="0"', '<xf xfId="0"'),
      ESTILOS.replace('xfId="0" applyNumberFormat', 'xfId="00" applyNumberFormat'),
      ESTILOS.replace('applyNumberFormat="1"', 'applyNumberFormat=" 1"'),
    ];
    for (const estilos of malos) expect(conEstilos(estilos), estilos).toThrow(/dañado/);
    // (Con función: "$&" en un texto de reemplazo es el texto encontrado.)
    const contabilidad = ESTILOS.replace(
      'formatCode="0"',
      () => 'formatCode="_-&quot;$&quot;\\ * #,##0_-;\\-&quot;$&quot;\\ * #,##0_-"',
    );
    expect(conEstilos(contabilidad)).not.toThrow();
    const celda = '<worksheet><sheetData><row><c s="01"><v>1</v></c></row></sheetData></worksheet>';
    expect(conEstilos(ESTILOS, celda)).toThrow(/estilo de celda/);
  });

  it('UTF-8 válido y sin declarar otra codificación (ronda 6)', () => {
    const latin = new Uint8Array([
      ...new TextEncoder().encode('<worksheet><sheetData/>'),
      0xe9,
      ...new TextEncoder().encode('</worksheet>'),
    ]);
    expect(
      revisar(
        base().map((p) => (p.nombre === 'xl/worksheets/sheet1.xml' ? { ...p, datos: latin } : p)),
      ),
    ).toThrow(/codificación/);
    const declarada = `<?xml version="1.0" encoding="ISO-8859-1"?><worksheet xmlns="${ESPACIO}"><sheetData/></worksheet>`;
    expect(revisar(base(declarada))).toThrow(/codificación/);
  });
});

describe('revisarPartes: filas, celdas y fórmulas (ronda 5)', () => {
  const sinNumerar = (xml: string) => new TextEncoder().encode(conEspacio(xml));
  const revisar = (xml: string | Uint8Array) => () =>
    revisarPartes(extraerPartes(zip([TIPOS, LIBRO, hoja(xml as string)])), LIMITES_XLSX);
  const datos = (filas: string) => `<worksheet><sheetData>${filas}</sheetData></worksheet>`;

  it('filas y celdas con número, en orden y sin repetir', () => {
    const malos = [
      datos('<row r="3"><c r="A3"><v>1</v></c></row><row r="3"><c r="A3"><v>2</v></c></row>'),
      datos('<row r="3"/><row r="2"/>'),
      datos('<row r="3"><c r="E3"><v>1</v></c><c r="E3"><v>2</v></c></row>'),
      datos('<row r="3"><c r="E3"><v>1</v></c><c r="B3"><v>2</v></c></row>'),
      datos('<row r="3"><c r="E9"><v>1</v></c></row>'),
      datos('<row r="0"/>'),
      datos('<row r="2" ht="abc"/>'),
      '<worksheet><cols><col min="1" max="3"/><col min="2" max="4"/></cols><sheetData/></worksheet>',
      '<worksheet><cols><col min="1" max="1" width="x"/></cols><sheetData/></worksheet>',
    ];
    for (const xml of malos) expect(revisar(xml), xml).toThrow(/dañado/);
    expect(revisar(sinNumerar(datos('<row><c r="A1"><v>1</v></c></row>')))).toThrow(
      /número de fila/,
    );
    expect(revisar(sinNumerar(datos('<row r="1"><c><v>1</v></c></row>')))).toThrow(/celda/);
  });

  it('una fórmula guarda un número, un texto (str), un lógico o un error, nunca un texto compartido o en línea', () => {
    const malos = [
      '<c t="inlineStr"><f>"1 200 000"</f><is><t>1 200 000</t></is></c>',
      '<c t="s"><f>A1</f><v>0</v></c>',
      '<c t="str"><f>A1</f><v>A&amp;amp;B</v></c>',
    ];
    for (const celda of malos)
      expect(revisar(datos(`<row>${celda}</row>`)), celda).toThrow(/dañado/);
    expect(revisar(datos('<row><c t="str"><f>A1</f><v>A&amp;B</v></c></row>'))).not.toThrow();
  });

  it('_xHHHH_: en la celda nunca, en los textos compartidos solo con mayúsculas (ronda 6)', () => {
    expect(revisar(datos('<row><c t="inlineStr"><is><t>S_x002D_1</t></is></c></row>'))).toThrow(
      /celda/,
    );
    expect(revisar(datos('<row><c t="str"><f>A1</f><v>pag_x006F_s</v></c></row>'))).toThrow(
      /celda/,
    );
    const conTextos = (t: string) => () =>
      revisarPartes(
        extraerPartes(
          zip([
            TIPOS,
            LIBRO,
            { nombre: 'xl/sharedStrings.xml', datos: `<sst><si><t>${t}</t></si></sst>` },
            hoja(datos('<row><c t="s"><v>0</v></c></row>')),
          ]),
        ),
        LIMITES_XLSX,
      );
    expect(conTextos('S_x002d_1')).toThrow(/textos compartidos/);
    expect(conTextos('línea_x000D_')).not.toThrow();
  });

  it('atributos lógicos solo 0, 1, true o false (ronda 6)', () => {
    expect(
      revisar('<worksheet><cols><col min="5" max="5" hidden=" 1"/></cols><sheetData/></worksheet>'),
    ).toThrow(/atributo/);
    expect(revisar('<worksheet><sheetFormatPr zeroHeight=" 1"/><sheetData/></worksheet>')).toThrow(
      /atributo/,
    );
    expect(
      revisar(
        '<worksheet><cols><col min="5" max="5" hidden="false"/></cols><sheetData/></worksheet>',
      ),
    ).not.toThrow();
  });

  it('rechaza DOCTYPE', () => {
    expect(revisar('<!DOCTYPE worksheet><worksheet><sheetData/></worksheet>')).toThrow(/XML/);
  });
});
