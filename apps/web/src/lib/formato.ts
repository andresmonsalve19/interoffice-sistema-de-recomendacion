/** Formatos de la web del cliente, en español de Colombia. */

const PESOS = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
});

/**
 * Un valor en pesos, sin centavos: «$ 410.000», con espacio duro para que el signo no quede en
 * otra línea que la cifra (Intl usa espacios distintos según el motor).
 */
export function pesos(valor: number): string {
  return PESOS.format(valor).replace(/\s/g, '\u00a0');
}

const MESES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
] as const;

/** «2027-02-01» como «1 de febrero de 2027», sin pasar por la zona horaria del navegador. */
export function fechaLarga(dia: string): string {
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dia);
  const mes = partes ? MESES[Number(partes[2]) - 1] : undefined;
  if (!partes || !mes) return dia;
  return `${Number(partes[3])} de ${mes} de ${partes[1]}`;
}

export interface Tramo {
  texto: string;
  negrita: boolean;
}

export type Bloque =
  { tipo: 'parrafo'; lineas: Tramo[][] } | { tipo: 'lista'; ordenada: boolean; items: Tramo[][] };

/** `**negrita**` dentro de una línea; lo demás es texto tal cual (sin enlaces ni HTML). */
export function tramos(linea: string): Tramo[] {
  const salida: Tramo[] = [];
  const partes = linea.split(/(\*\*[^*\n]+\*\*)/);
  for (const parte of partes) {
    if (!parte) continue;
    const negrita = /^\*\*[^*\n]+\*\*$/.test(parte);
    salida.push({ texto: negrita ? parte.slice(2, -2) : parte, negrita });
  }
  return salida;
}

const VINETA = /^\s*[-*•]\s+/;
const NUMERO = /^\s*\d{1,2}[.)]\s+/;

/**
 * Lo poco de Markdown que escribe el asesor, para mostrarlo como texto: párrafos, listas con
 * viñetas o números y negrita. Los encabezados (`#`) quedan como párrafos en negrita. Nada de
 * esto produce HTML: React escapa cada tramo.
 */
export function bloques(texto: string): Bloque[] {
  const salida: Bloque[] = [];
  let parrafo: Tramo[][] = [];
  let lista: { ordenada: boolean; items: Tramo[][] } | null = null;
  const cerrar = () => {
    if (parrafo.length) salida.push({ tipo: 'parrafo', lineas: parrafo });
    if (lista) salida.push({ tipo: 'lista', ...lista });
    parrafo = [];
    lista = null;
  };
  for (const cruda of texto.replace(/\r\n?/g, '\n').split('\n')) {
    const linea = cruda.trimEnd();
    if (!linea.trim()) {
      cerrar();
      continue;
    }
    const vineta = VINETA.test(linea);
    const numero = NUMERO.test(linea);
    if (vineta || numero) {
      if (parrafo.length || (lista && lista.ordenada !== numero)) cerrar();
      lista ??= { ordenada: numero, items: [] };
      lista.items.push(tramos(linea.replace(vineta ? VINETA : NUMERO, '')));
      continue;
    }
    if (lista) cerrar();
    const titulo = /^\s*#{1,6}\s+(.*)$/.exec(linea);
    parrafo.push(
      titulo
        ? [{ texto: (titulo[1] ?? '').replace(/\*\*/g, ''), negrita: true }]
        : tramos(linea.trim()),
    );
  }
  cerrar();
  return salida;
}

/**
 * El texto del asesor sin marcas, para el lector de pantalla: cada línea o viñeta seguida, con
 * punto si no termina en signo de puntuación (así no se leen pegadas).
 */
export function textoPlano(texto: string): string {
  const lineas = bloques(texto).flatMap((b) => (b.tipo === 'parrafo' ? b.lineas : b.items));
  return lineas
    .map((l) =>
      l
        .map((t) => t.texto)
        .join('')
        .trim(),
    )
    .filter(Boolean)
    .map((l, i, todas) => (i < todas.length - 1 && !/[.:;,!?…]$/.test(l) ? `${l}.` : l))
    .join(' ');
}
