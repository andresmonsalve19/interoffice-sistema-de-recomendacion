'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { useBordesOcultos } from '../lib/desborde';
import { numero } from '../lib/catalogo';
import { totalPaginas } from '../lib/filtros';
import { Aviso, Boton, FOCO } from './ui';

/** Clases de las celdas: encabezados con `scope` y filas legibles en pantallas angostas. */
/** Diseño `.t`: encabezado en arena clara, 13 px y en negrita; celdas de 11 × 14 px. */
export const TH =
  'px-3.5 py-[11px] text-left text-[13px] font-bold whitespace-nowrap text-suave bg-arena-clara';
/** Encabezado de una columna de cifras: alineado a la derecha, como sus celdas. */
export const TH_NUM =
  'px-3.5 py-[11px] text-right text-[13px] font-bold whitespace-nowrap text-suave bg-arena-clara';
export const TD = 'px-3.5 py-[11px] align-middle text-sm text-tinta';
/** Diseño `.boton-fila` y los enlaces del texto: índigo, en negrita y subrayados. */
export const ENLACE = `font-semibold text-marino underline underline-offset-3 hover:text-indigo-osc ${FOCO}`;
/** Enlace suelto (fuera de un párrafo): con el alto mínimo táctil de 44 px. */
export const ENLACE_SUELTO = `inline-flex min-h-11 items-center ${ENLACE}`;
/** Diseño `.boton-fila`: lo que abre una fila (fecha, nombre), índigo, en negrita y subrayado. */
export const ENLACE_FILA = `inline-flex min-h-11 items-center rounded-sm font-bold text-indigo underline underline-offset-3 hover:text-indigo-osc ${FOCO}`;

/**
 * Tabla con título y desplazamiento horizontal (diseño `.caja-t` + `.t`). Si no cabe, el
 * contenedor que se desplaza se puede enfocar y tiene nombre, para moverlo con el teclado
 * (WCAG 2.1.1); si cabe, no agrega una parada de tabulación de más. Mientras carga otra página o
 * filtro, se marca ocupada y se atenúa, sin quitar lo anterior.
 *
 * `leyenda` es el texto visible arriba de la tabla («Toque un precio para cambiarlo…»); el título
 * sigue siendo el nombre de la región. `pie` va dentro de la misma caja, debajo (la paginación).
 */
export function Tabla({
  titulo,
  tituloVisible = false,
  leyenda,
  ocupada = false,
  anchoMinimo,
  compacta = false,
  pie,
  children,
}: {
  titulo: string;
  tituloVisible?: boolean;
  leyenda?: string;
  ocupada?: boolean;
  /** Ancho mínimo de la tabla en px (el diseño: 1080 en Productos); más angosto, se desplaza. */
  anchoMinimo?: number;
  /**
   * Celdas con 10 px a los lados en vez de 14: para una tabla con una columna más que el diseño
   * (Productos con «Inventario», context/12 B94), así cabe a 1440 px sin desplazarse.
   */
  compacta?: boolean;
  pie?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  const contenedor = useRef<HTMLDivElement>(null);
  const { desborda, izquierda, derecha } = useBordesOcultos(contenedor);
  const envuelta = Boolean(pie || leyenda);
  const sombra =
    'pointer-events-none absolute inset-y-0 z-[1] w-6 from-tinta/12 to-transparent transition-opacity duration-150 motion-reduce:transition-none';
  const region = (
    <div className="relative">
      <div
        ref={contenedor}
        role="region"
        aria-labelledby={id}
        tabIndex={desborda ? 0 : undefined}
        // `relative`: los textos solo para el lector (`sr-only`) quedan dentro y no ensanchan la página.
        className={`relative overflow-x-auto ${
          envuelta ? '' : 'rounded-tabla border border-filete bg-white'
        } ${FOCO}`}
      >
        <table
          aria-busy={ocupada || undefined}
          aria-describedby={leyenda ? `${id}-leyenda` : undefined}
          style={anchoMinimo ? { minWidth: anchoMinimo } : undefined}
          // `compacta` gana a `px-3.5` de TD por especificidad (`.x td`), sin `!important`.
          className={`cifra w-full border-collapse text-sm ${ocupada ? 'opacity-80' : ''} ${
            compacta ? '[&_td]:px-2.5 [&_th]:px-2.5' : ''
          }`}
        >
          <caption
            id={id}
            className={
              tituloVisible && !leyenda
                ? 'px-3.5 pt-3.5 pb-2 text-left font-titulo text-base font-semibold text-tinta'
                : 'sr-only'
            }
          >
            {titulo}
          </caption>
          {children}
        </table>
      </div>
      <span
        aria-hidden="true"
        className={`${sombra} left-0 rounded-l-tabla bg-linear-to-r ${izquierda ? 'opacity-100' : 'opacity-0'}`}
      />
      <span
        aria-hidden="true"
        className={`${sombra} right-0 rounded-r-tabla bg-linear-to-l ${derecha ? 'opacity-100' : 'opacity-0'}`}
      />
    </div>
  );
  // Si no cabe, se dice con palabras además de la sombra (también en el celular, sin barra visible).
  const pista = desborda ? (
    <p className="px-3.5 pt-2 text-[13px] text-suave" aria-hidden="true">
      Deslice la tabla a los lados para ver todas las columnas.
    </p>
  ) : null;
  // Siempre el mismo árbol: si la tabla cambiara de padre al desbordar, se volvería a montar.
  if (!envuelta)
    return (
      <div className="min-w-0">
        {region}
        {pista}
      </div>
    );
  return (
    <div className="overflow-hidden rounded-tabla border border-filete bg-white">
      {/* La instrucción va fuera de lo que se desplaza: en el celular se lee entera. */}
      {leyenda ? (
        <p id={`${id}-leyenda`} className="px-3.5 py-3 text-sm text-suave">
          {leyenda}
        </p>
      ) : null}
      {region}
      {pista ? <div className="border-t border-filete pb-2">{pista}</div> : null}
      {pie ? <div className="border-t border-filete px-3.5 py-3">{pie}</div> : null}
    </div>
  );
}

export function Encabezado({ children }: { children: ReactNode }) {
  return (
    <thead className="border-b border-filete bg-arena-clara">
      <tr>{children}</tr>
    </thead>
  );
}

/** Fila del cuerpo con línea divisoria. */
export const FILA = 'border-b border-filete last:border-b-0 hover:bg-arena-hover';

/**
 * Los números de página que se muestran: la primera, la última, la actual con sus vecinas y,
 * al empezar o terminar, las tres de la punta («1 2 3 … 35», como el diseño). `null` es un salto.
 */
export function numerosDePagina(pagina: number, paginas: number): (number | null)[] {
  const elegidas = new Set([1, paginas, pagina - 1, pagina, pagina + 1]);
  if (pagina <= 2) [2, 3].forEach((n) => elegidas.add(n));
  if (pagina >= paginas - 1) [paginas - 1, paginas - 2].forEach((n) => elegidas.add(n));
  const ordenadas = [...elegidas].filter((n) => n >= 1 && n <= paginas).sort((a, b) => a - b);
  const resultado: (number | null)[] = [];
  for (const [indice, numeroPagina] of ordenadas.entries()) {
    const anterior = ordenadas[indice - 1];
    // Si falta una sola página, va ella y no «…»: «1 2 3», no «1 … 3».
    if (anterior !== undefined && numeroPagina - anterior === 2) resultado.push(anterior + 1);
    else if (anterior !== undefined && numeroPagina - anterior > 2) resultado.push(null);
    resultado.push(numeroPagina);
  }
  return resultado;
}

/**
 * Páginas de un listado (diseño: «Mostrando 50 de 245» y los números en cuadros de 36 px), con
 * enlaces reales: se abren en otra pestaña y el «Atrás» funciona. Una página fuera de rango (la
 * dirección vieja o el último precio de la última página que se quitó) lleva a la última.
 */
export function Paginacion({
  nombre,
  pagina,
  porPagina,
  total,
  enPagina,
  hrefDe,
  sinSubir = false,
}: {
  /** Qué se pagina, para el nombre de la navegación («Páginas de productos»). */
  nombre: string;
  pagina: number;
  porPagina: number;
  total: number;
  /** Cuántas filas hay en esta página. */
  enPagina: number;
  hrefDe: (pagina: number) => string;
  /** No sube al principio al cambiar de página: la tabla está abajo de otra cosa (Importaciones). */
  sinSubir?: boolean;
}) {
  const router = useRouter();
  const paginas = totalPaginas(total, porPagina);
  const fuera = pagina > paginas;
  const hrefUltima = hrefDe(paginas);
  useEffect(() => {
    if (fuera) router.replace(hrefUltima, { scroll: !sinSubir });
  }, [fuera, hrefUltima, router, sinSubir]);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-suave">
      <p className="cifra">
        {total === 0
          ? 'Sin resultados.'
          : fuera
            ? 'Esta página ya no existe; vamos a la última…'
            : `Mostrando ${numero(enPagina)} de ${numero(total)}`}
      </p>
      {paginas > 1 ? (
        <nav aria-label={`Páginas de ${nombre}`}>
          <ul className="flex gap-1.5">
            {numerosDePagina(pagina, paginas).map((numeroPagina, indice) =>
              numeroPagina === null ? (
                <li key={`salto-${indice}`} aria-hidden="true" className="self-center">
                  …
                </li>
              ) : (
                <li key={numeroPagina}>
                  <Link
                    href={hrefDe(numeroPagina)}
                    scroll={!sinSubir}
                    aria-current={numeroPagina === pagina ? 'page' : undefined}
                    aria-label={`Página ${numero(numeroPagina)}`}
                    className={`cifra grid size-9 place-items-center rounded-lg border text-sm font-semibold ${
                      numeroPagina === pagina
                        ? 'border-indigo bg-indigo text-white'
                        : 'border-filete bg-white text-tinta hover:border-indigo hover:bg-lila'
                    } ${FOCO}`}
                  >
                    {numero(numeroPagina)}
                  </Link>
                </li>
              ),
            )}
          </ul>
        </nav>
      ) : null}
    </div>
  );
}

/**
 * Error al cargar un listado o una ficha, con la opción de volver a intentar. Con
 * `desactualizado`, lo que sigue en pantalla es de antes (falló al recargar tras un cambio).
 */
export function ErrorCarga({
  mensaje,
  alReintentar,
  desactualizado = false,
}: {
  mensaje: string;
  alReintentar: () => void;
  desactualizado?: boolean;
}) {
  // `role="alert"`: un error al filtrar o recargar se anuncia aunque el foco siga en el botón.
  return (
    <div role="alert">
      <Aviso tono="error" titulo={desactualizado ? 'No se pudo actualizar' : 'No se pudo cargar'}>
        <p>{mensaje}</p>
        {desactualizado ? <p className="mt-1">Lo que ve abajo puede no estar al día.</p> : null}
        <div className="mt-3">
          <Boton
            variante="secundario"
            onClick={(evento) => {
              // Al reintentar, este aviso se desmonta: el foco pasa antes al contenido de la página
              // para no caer al <body> (WCAG 2.4.3).
              if (document.activeElement === evento.currentTarget) {
                document.getElementById('contenido')?.focus();
              }
              alReintentar();
            }}
          >
            Reintentar
          </Boton>
        </div>
      </Aviso>
    </div>
  );
}

/** «Activo», «Inactivo», «Prueba»…: texto, no solo color (WCAG 1.4.1). */
export function Etiqueta({
  tono = 'neutro',
  children,
}: {
  tono?: 'neutro' | 'bien' | 'alerta' | 'error' | 'apagado';
  children: ReactNode;
}) {
  // Diseño `.chip`: píldora sin borde; neu en lila, ok en verde, av en ámbar y er en rojo.
  const tonos = {
    neutro: 'bg-lila text-indigo',
    bien: 'bg-ok-fondo text-ok',
    alerta: 'bg-aviso-fondo text-aviso',
    error: 'bg-error-fondo text-error',
    apagado: 'bg-arena-media text-suave',
  } as const;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-[3px] text-[13px] leading-snug font-semibold whitespace-nowrap ${tonos[tono]}`}
    >
      {children}
    </span>
  );
}

/** Espera tras la última tecla antes de buscar (filtros en vivo). */
export const ESPERA_BUSQUEDA_MS = 400;
/** Espera tras cambiar una lista desplegable antes de filtrar (las flechas la cambian en cada paso). */
export const ESPERA_LISTA_MS = 300;

/**
 * Filtros de un listado, que quedan en la dirección. `alFiltrar` recibe los valores del
 * formulario. Los campos no se controlan: cuando la dirección cambia por fuera («Atrás»), se
 * ponen los `valores` de la dirección en el mismo formulario, sin volver a montarlo (el foco se
 * queda donde estaba).
 *
 * Con `enVivo` (el diseño del panel), no hay botón: un selector filtra al elegir y el texto,
 * cuando se deja de escribir. Solo cambia la tabla, no el lugar ni el foco (WCAG 3.2.2), y la
 * página anuncia cuántos quedan. Mientras se escribe, `reemplazar` es verdadero: la dirección se
 * reemplaza en vez de sumar una entrada al historial por cada pausa.
 * Sin `enVivo`, se aplican al enviar con «Filtrar».
 */
export function BarraFiltros({
  nombre,
  valores,
  alFiltrar,
  hrefLimpiar,
  hayFiltros,
  enVivo = false,
  clase = '',
  children,
}: {
  nombre: string;
  /** Los filtros de la dirección, por `name` de campo. */
  valores: Record<string, string>;
  alFiltrar: (valores: FormData, opciones: { reemplazar: boolean }) => void;
  hrefLimpiar?: string;
  hayFiltros?: boolean;
  enVivo?: boolean;
  /** Clases de más, como la base de ancho de un filtro en particular (diseño de Productos). */
  clase?: string;
  children: ReactNode;
}) {
  const formulario = useRef<HTMLFormElement>(null);
  const espera = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (espera.current) clearTimeout(espera.current);
    },
    [],
  );
  const firma = JSON.stringify(valores);
  useEffect(() => {
    const elementos = formulario.current?.elements;
    if (!elementos) return;
    for (const [clave, valor] of Object.entries(JSON.parse(firma) as Record<string, string>)) {
      const campo = elementos.namedItem(clave);
      if (campo instanceof HTMLInputElement || campo instanceof HTMLSelectElement) {
        // Lo que se está escribiendo no se toca: la dirección llega recortada («silla» por
        // «silla ») y con retraso, y pisaría el espacio o las letras nuevas.
        if (campo === document.activeElement) continue;
        if (campo.value.trim() !== valor) campo.value = valor;
      }
    }
  }, [firma]);
  return (
    <form
      ref={formulario}
      role="search"
      aria-label={`Filtrar ${nombre}`}
      onSubmit={(evento) => {
        evento.preventDefault();
        if (espera.current) clearTimeout(espera.current);
        alFiltrar(new FormData(evento.currentTarget), { reemplazar: false });
      }}
      onChange={(evento) => {
        if (!enVivo) return;
        const campo = evento.target;
        const formularioActual = evento.currentTarget;
        if (espera.current) clearTimeout(espera.current);
        // Una lista también espera un poco: con las flechas cambia en cada paso y no debe
        // dejar una entrada del historial por cada opción que se cruza.
        const esLista = campo instanceof HTMLSelectElement;
        espera.current = setTimeout(
          () => alFiltrar(new FormData(formularioActual), { reemplazar: !esLista }),
          esLista ? ESPERA_LISTA_MS : ESPERA_BUSQUEDA_MS,
        );
      }}
      // Diseño: los filtros en una fila que se parte sola; la búsqueda, el doble de ancha.
      className={`flex flex-wrap items-start gap-3 [&>*]:flex-[1_1_150px] [&>*:first-child]:flex-[2_1_260px] ${clase}`}
    >
      {children}
      {enVivo ? null : (
        <div className="flex flex-none! flex-wrap items-center gap-3 self-start pt-[27px]">
          <Boton type="submit">Filtrar</Boton>
          {hayFiltros && hrefLimpiar ? (
            <Link href={hrefLimpiar} className={`min-h-11 content-center px-1 ${ENLACE}`}>
              Quitar filtros
            </Link>
          ) : null}
        </div>
      )}
    </form>
  );
}

/** Texto de un campo del formulario de filtros (vacío si no está). */
export function valorDe(valores: FormData, clave: string): string {
  const valor = valores.get(clave);
  return typeof valor === 'string' ? valor.trim() : '';
}

/** Un dato que no hay, con texto para el lector de pantalla en vez de solo un guion. */
export function SinDato({ texto }: { texto: string }) {
  return (
    <>
      <span aria-hidden="true" className="text-suave">
        —
      </span>
      <span className="sr-only">{texto}</span>
    </>
  );
}
