// Genera la parte de colores del tema «Luz del Caribe» para Uptime Kuma (ADR-049).
//
// Kuma trae sus colores fijos en su CSS compilado (Bootstrap y los componentes de Vue), repartidos
// en muchos archivos. En vez de copiar a mano cada regla, este script lee el CSS de la imagen
// oficial y, por cada regla que usa un color de la tabla, escribe la misma regla solo con esas
// declaraciones y el color del panel: las del modo claro con `COLORES` y las del modo oscuro
// (`.dark`, que Kuma pone en el body) con `COLORES_OSCURO`, la versión «noche» del panel. Lo usa
// armar.mjs al construir la imagen `despliegue`: si Kuma cambia de versión, el tema se vuelve a
// generar con su CSS nuevo.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** Color de Kuma → color del panel (apps/admin/src/app/globals.css). El modo claro. */
export const COLORES = {
  // Verde de Kuma (botones, enlaces, activo) → verde de acción del panel.
  '#5cdd8b': '#00843f',
  '#6ce097': '#006b33',
  '#74e29c': '#006b33',
  '#7ce8a4': '#006b33',
  '#7de4a2': '#006b33',
  '#53c77d': '#006b33',
  '#4ebc76': '#00843f',
  '#aeeec5': '#7fc19f',
  '#cef5dc': '#bfe3cc',
  '#def8e8': '#e3f4ea',
  '#d3ecdc': '#e3f4ea',
  '#cde5d7': '#bfe3cc',
  '#c8dfd1': '#bfe3cc',
  '#255838': '#23266f',
  '#1e462d': '#23266f',
  '#41b883': '#00843f',
  '#266d4d': '#00602e',
  '#4caf50': '#00843f',
  // Fondos de lo elegido o activo → lila del panel.
  '#e7faec': '#ecedf6',
  '#effcf3': '#ecedf6',
  '#cdf8f4': '#ecedf6',
  // Éxito de Bootstrap → ok del panel.
  '#198754': '#00602e',
  '#146c43': '#00461f',
  '#157347': '#00461f',
  '#13653f': '#00461f',
  '#0f5132': '#00461f',
  '#d1e7dd': '#e3f4ea',
  '#badbcc': '#bfe3cc',
  // Peligro → error del panel.
  '#dc3545': '#b3261e',
  '#e15361': '#b3261e',
  '#dc143c': '#b3261e',
  '#ff5252': '#b3261e',
  '#bb2d3b': '#7a1913',
  '#b02a37': '#7a1913',
  '#a52834': '#7a1913',
  '#842029': '#7a1913',
  '#f8d7da': '#fce8e6',
  '#f5c2c7': '#f3c3be',
  // Aviso (pendiente) → «Con fallas» del diseño y aviso del panel.
  '#f8a306': '#c26a00',
  '#ffc107': '#c26a00',
  '#d38b05': '#c26a00',
  '#f9ac1f': '#9a4a00',
  '#f9b12b': '#9a4a00',
  '#f9b538': '#9a4a00',
  '#956204': '#5c2c00',
  '#fde3b4': '#f1d3a6',
  '#feedcd': '#fff1dc',
  // Mantenimiento e información → índigo del panel.
  '#1747f5': '#2d318c',
  '#0dcaf0': '#2d318c',
  '#0baccc': '#2d318c',
  '#25cff2': '#23266f',
  '#31d2f2': '#23266f',
  '#3dd5f3': '#23266f',
  '#055160': '#23266f',
  '#cff4fc': '#ecedf6',
  '#b6effb': '#dcddf5',
  '#2196f3': '#2d318c',
  '#1976d2': '#2d318c',
  // Tinta, textos suaves, filetes y fondos neutros.
  '#212529': '#1b1f3b',
  '#111': '#1b1f3b',
  '#35495e': '#1b1f3b',
  '#6c757d': '#5a5d74',
  '#aaa': '#5a5d74',
  '#dee2e6': '#e6dfcf',
  '#ced4da': '#8a826e',
  '#e9ecef': '#f4efe3',
  '#f8f9fa': '#f6f2e8',
  '#f0f8ff': '#f6f2e8',
};

/**
 * Modo oscuro: color oscuro de Kuma → la versión «noche» del panel (fondo índigo muy oscuro,
 * tarjetas y filetes índigo, letras claras y el verde del diseño). El diseño no trae modo oscuro:
 * estos tonos salen del índigo y el verde del panel (context/12 B98).
 */
export const COLORES_OSCURO = {
  // Fondos: página, tarjetas y menús, y lo elevado (hover, elegido, campos de solo lectura).
  '#090c10': '#12142c',
  '#0d1117': '#1a1d3d',
  '#161b22': '#1a1d3d',
  '#1f2937': '#1a1d3d',
  '#212121': '#1a1d3d',
  '#070a10': '#23274f',
  '#101419': '#23274f',
  '#232f3b': '#23274f',
  '#282f39': '#23274f',
  '#484848': '#23274f',
  '#020b05': '#12142c',
  // Filetes y la barra vacía de cada servicio.
  '#1d2634': '#363a6e',
  '#2d2d2d': '#363a6e',
  '#848484': '#34386a',
  // Letras.
  '#b1b8c0': '#d6d8ec',
  '#f0f6fc': '#eceef8',
  '#6b7280': '#8f92b8',
  '#535864': '#8f92b8',
  // Verde y el primario del selector de fechas.
  '#5cdd8b': '#00a551',
  '#7ce8a4': '#3ccf85',
  '#005cb2': '#00843f',
  // Peligro: el rojo claro, que se lee sobre la noche.
  '#dc3545': '#ff7a70',
};

/**
 * ¿Es un selector del modo oscuro de Kuma (o de su selector de fechas)? `.dark` como clase entera
 * (no `.dark-calendar`), y no dentro de `:not(…)`, que es justo lo contrario.
 */
export function esOscuro(selector) {
  const sinNegaciones = selector.replace(/:not\([^)]*\)/g, '');
  return /\.dark(?![\w-])|theme_dark/.test(sinNegaciones);
}

/** Cambia los colores de una declaración. Respeta la transparencia (#rrggbbaa). */
export function cambiarColores(valor, tabla = COLORES) {
  return valor.replace(/#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})\b/gi, (color) => {
    const bajo = color.toLowerCase();
    if (tabla[bajo]) return tabla[bajo];
    if (bajo.length === 9 && tabla[bajo.slice(0, 7)])
      return tabla[bajo.slice(0, 7)] + bajo.slice(7);
    return color;
  });
}

/** Parte una lista de selectores en sus comas de primer nivel (no las de `:is(.a,.b)`). */
export function partirSelectores(selector) {
  const partes = [];
  let nivel = 0;
  let desde = 0;
  for (let i = 0; i < selector.length; i += 1) {
    const c = selector[i];
    if (c === '(' || c === '[') nivel += 1;
    else if (c === ')' || c === ']') nivel -= 1;
    else if (c === ',' && nivel === 0) {
      partes.push(selector.slice(desde, i));
      desde = i + 1;
    }
  }
  partes.push(selector.slice(desde));
  return partes;
}

/** Más peso que la regla original, para ganarle aunque Kuma cargue su CSS después. */
export function conMasPeso(selector) {
  return partirSelectores(selector)
    .map((parte) => {
      const s = parte.trim();
      if (s.startsWith(':root')) return `html${s}`;
      if (/^html\b/.test(s)) return `html:root${s.slice(4)}`;
      return `html ${s}`;
    })
    .join(',');
}

/** Recorre el CSS con una pila de llaves: guarda las reglas con sus @media. */
export function generar(css) {
  // Sin comentarios ni las reglas de una línea (`@charset "UTF-8";`, `@import …;`): si no, quedan
  // pegadas al selector de la primera regla, que se descartaría por empezar con `@`.
  const sinComentarios = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@(charset|import|namespace|layer)\b[^;{]*;/g, '');
  const salida = [];
  const pila = [];
  let i = 0;
  let inicio = 0;
  while (i < sinComentarios.length) {
    const c = sinComentarios[i];
    if (c === '{') {
      pila.push(sinComentarios.slice(inicio, i).trim());
      inicio = i + 1;
    } else if (c === '}') {
      const cabeza = pila.pop() ?? '';
      const cuerpo = sinComentarios.slice(inicio, i);
      inicio = i + 1;
      const dentroDe = pila.filter((p) => p.startsWith('@'));
      const enAnimacion = [...pila, cabeza].some((p) =>
        /^@(-webkit-)?keyframes|^@font-face/.test(p),
      );
      if (!cabeza.startsWith('@') && !enAnimacion && !cuerpo.includes('{')) {
        // Una lista con selectores claros y oscuros se parte: cada grupo, con su tabla.
        const partes = partirSelectores(cabeza).map((s) => s.trim());
        for (const [grupo, tabla] of [
          [partes.filter((s) => !esOscuro(s)), COLORES],
          [partes.filter((s) => esOscuro(s)), COLORES_OSCURO],
        ]) {
          if (grupo.length === 0) continue;
          const cambiadas = cuerpo
            .split(';')
            .map((d) => d.trim())
            .filter((d) => d.includes(':') && /#[0-9a-f]{3,8}\b/i.test(d))
            .map((d) => [d, cambiarColores(d, tabla)])
            .filter(([antes, despues]) => antes !== despues)
            .map(([, despues]) => despues);
          if (cambiadas.length === 0) continue;
          let regla = `${conMasPeso(grupo.join(','))}{${cambiadas.join(';')}}`;
          for (const envoltura of [...dentroDe].reverse()) regla = `${envoltura}{${regla}}`;
          salida.push(regla);
        }
      }
    }
    i += 1;
  }
  return salida.join('\n');
}

/** Junta los colores de todos los CSS de una carpeta (en orden por nombre, para que sea estable). */
export function generarCarpeta(carpeta) {
  const partes = readdirSync(carpeta)
    .filter((n) => n.endsWith('.css'))
    .sort()
    .map((n) => generar(readFileSync(join(carpeta, n), 'utf8')))
    .filter(Boolean);
  return `/* Colores generados desde el CSS de Kuma (infra/kuma/tema/generar.mjs). */\n${partes.join('\n')}\n`;
}
