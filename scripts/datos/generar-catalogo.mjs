// Genera context/data/catalogo.csv uniendo dos fuentes de la memoria del proyecto:
//  - context/03-catalogo-productos.md: producto del catálogo PDF, características (texto fiel),
//    mecanismos, brazos e imagen;
//  - context/13-mapeo-catalogo-lista.md: filas de la lista de precios de cada producto.
// No agrega datos propios: si una fila de 13 no se encuentra, la reporta por stderr.
// Uso:  node scripts/datos/generar-catalogo.mjs "$(pwd)" > context/data/catalogo.csv
import fs from 'node:fs';
const raiz = process.argv[2];
const leer = (f) => fs.readFileSync(`${raiz}/context/${f}`, 'utf8');
const celdas = (l) =>
  l
    .split('|')
    .slice(1, -1)
    .map((c) => c.trim());
const norm = (s) => s.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().toUpperCase();

// 03: nombre → { caracteristicas, imagen, mecanismos, brazos, seccion }
const cat = [];
let seccion = '';
let pagina = '';
let encabezado = null;
for (const l of leer('03-catalogo-productos.md').split('\n')) {
  const h = l.match(/^#{2,3} (?:\d+(?:\.\d+)*\.? )?(.*)$/);
  if (h) {
    const m = h[1].match(/^(.*?)\s*\((p[áa]gs?\.[^)]*)\)\s*$/);
    seccion = (m ? m[1] : h[1]).trim();
    pagina = m ? m[2].replace(/^p[áa]gs?\.\s*/, '') : '';
    encabezado = null;
    continue;
  }
  if (!l.startsWith('|')) continue;
  const c = celdas(l);
  if (/^-+$/.test(c[0]?.replace(/[:\s]/g, ''))) continue;
  if (!c[0].startsWith('**')) {
    encabezado = c;
    continue;
  }
  const img = l.match(/\]\((catalogo\/imagenes\/[^)]+\.png)\)/);
  if (!img) continue;
  const nombre = c[0].match(/^\*\*(.+?)\*\*/)[1].trim();
  const idx = (t) => encabezado?.findIndex((e) => e.startsWith(t)) ?? -1;
  const val = (t) => {
    const i = idx(t);
    return i >= 0 ? c[i] : '';
  };
  cat.push({
    seccion,
    pagina,
    catalogo: nombre,
    ...separarNotas(c[1]),
    mecanismos: val('Mecanismos').replace(/^—$/, ''),
    brazos: val('Brazos').replace(/^—$/, ''),
    imagen: img[1],
  });
}

/**
 * Separa las características textuales del catálogo de las notas editoriales de context/03:
 * - quita las marcas `*[sic]*` (el texto original se conserva tal cual);
 * - si la celda empieza con comillas, no es una lista de características sino una cita con
 *   comentario (VANA, A-NOVA): va completa a `nota_fuente`, que el seed NO carga.
 */
function separarNotas(celda) {
  const limpio = celda.replace(/\s*\*\[sic\]\*/g, '').trim();
  if (limpio.startsWith('"')) return { caracteristicas: '', nota_fuente: limpio };
  if (/\*[^*]+\*/.test(limpio)) throw new Error(`Nota editorial sin tratar: ${limpio}`);
  return { caracteristicas: limpio, nota_fuente: '' };
}

// 13: nombre catálogo → filas
const filas = new Map();
for (const l of leer('13-mapeo-catalogo-lista.md').split('\n')) {
  if (!l.startsWith('|')) continue;
  const c = celdas(l);
  if (c.length < 3 || !/^\d/.test(c[1])) continue;
  if (c[0].startsWith('*(')) continue;
  const base = norm(c[0].replace(/\s*\((MS|MB2|MB3)\)$/, ''));
  const lista = [];
  for (const parte of c[1].split(/[,\s]+/)) {
    const r = parte.match(/^(\d+)(?:[–-](\d+))?$/);
    if (!r) continue;
    const a = +r[1],
      b = r[2] ? +r[2] : a;
    for (let i = a; i <= b; i++) lista.push(i);
  }
  filas.set(base, [...(filas.get(base) ?? []), ...lista]);
}

const sinFilas = [];
const salida = cat.map((p) => {
  const f = filas.get(norm(p.catalogo));
  if (!f) sinFilas.push(p.catalogo);
  return { ...p, filas: (f ?? []).join(';') };
});
const usados = new Set(cat.map((p) => norm(p.catalogo)));
const sinCatalogo = [...filas.keys()].filter((k) => !usados.has(k));
console.error(
  'catálogo:',
  salida.length,
  '| sin filas:',
  sinFilas,
  '| en 13 sin catálogo:',
  sinCatalogo,
);
const esc = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const cols = [
  'seccion',
  'pagina',
  'catalogo',
  'filas',
  'caracteristicas',
  'mecanismos',
  'brazos',
  'imagen',
  'nota_fuente',
];
process.stdout.write(
  [cols.join(','), ...salida.map((r) => cols.map((k) => esc(r[k])).join(','))].join('\n') + '\n',
);
