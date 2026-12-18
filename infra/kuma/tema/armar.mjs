// Arma los archivos del tema de Kuma (ADR-049) desde el `dist` de la imagen oficial de Kuma.
// Uso: node armar.mjs <dist-de-kuma> <carpeta-del-tema> <salida>
// Deja en <salida>: index.html con el <link> al tema, sus copias .br y .gz (Kuma sirve la
// comprimida si existe: sin ellas daría la vieja) e interoffice/tema.css (colores + base).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { generarCarpeta } from './generar.mjs';

const [dist, tema, salida] = process.argv.slice(2);
if (!dist || !tema || !salida) {
  console.error('Uso: node armar.mjs <dist-de-kuma> <carpeta-del-tema> <salida>');
  process.exit(1);
}
const ENLACE = '<link rel="stylesheet" href="/interoffice/tema.css">';

function conEnlace(html) {
  const partes = html.split('</head>');
  if (partes.length !== 2) throw new Error('El index.html de Kuma no tiene un solo </head>.');
  return `${partes[0]}${ENLACE}\n</head>${partes[1]}`;
}

const colores = generarCarpeta(join(dist, 'assets'));
if (colores.split('\n').length < 50)
  throw new Error('Se generaron muy pocas reglas de color: ¿cambió el CSS de Kuma?');
const css = `${colores}\n${readFileSync(join(tema, 'base.css'), 'utf8')}`;
const html = conEnlace(readFileSync(join(dist, 'index.html'), 'utf8'));

mkdirSync(join(salida, 'interoffice'), { recursive: true });
writeFileSync(join(salida, 'interoffice', 'tema.css'), css);
writeFileSync(join(salida, 'index.html'), html);
writeFileSync(join(salida, 'index.html.gz'), gzipSync(html, { level: 9 }));
writeFileSync(
  join(salida, 'index.html.br'),
  brotliCompressSync(html, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }),
);
console.info(`Tema de Kuma: ${css.length} bytes de CSS.`);
