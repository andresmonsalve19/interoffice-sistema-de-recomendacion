'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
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

/**
 * Tabla con título (`caption`) y desplazamiento horizontal. Si no cabe, el contenedor que se
 * desplaza se puede enfocar y tiene nombre, para moverlo con el teclado (WCAG 2.1.1); si cabe,
 * no agrega una parada de tabulación de más. Mientras carga otra página o filtro, se marca
 * ocupada y se atenúa, sin quitar lo anterior.
 */
export function Tabla({
  titulo,
  tituloVisible = false,
  ocupada = false,
  children,
}: {
  titulo: string;
  tituloVisible?: boolean;
  ocupada?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const contenedor = useRef<HTMLDivElement>(null);
  const [desborda, setDesborda] = useState(false);
  useEffect(() => {
    const elemento = contenedor.current;
    if (!elemento) return;
    const medir = () => setDesborda(elemento.scrollWidth > elemento.clientWidth);
    medir();
    const observador = new ResizeObserver(medir);
    observador.observe(elemento);
    if (elemento.firstElementChild) observador.observe(elemento.firstElementChild);
    return () => observador.disconnect();
  }, []);
  return (
    <div
      ref={contenedor}
      role="region"
      aria-labelledby={id}
      tabIndex={desborda ? 0 : undefined}
      // `relative`: los textos solo para el lector (`sr-only`) quedan dentro y no ensanchan la página.
      className={`relative overflow-x-auto rounded-tabla border border-filete bg-white ${FOCO}`}
    >
      <table
        aria-busy={ocupada || undefined}
        className={`cifra w-full border-collapse text-sm ${ocupada ? 'opacity-80' : ''}`}
      >
        <caption
          id={id}
          className={
            tituloVisible
              ? 'px-3.5 pt-3.5 pb-2 text-left font-titulo text-base font-semibold text-tinta'
              : 'sr-only'
          }
        >
          {titulo}
        </caption>
        {children}
      </table>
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
export const FILA = 'border-b border-filete last:border-b-0 hover:bg-sol';

/**
 * Páginas de un listado, con enlaces reales: se abren en otra pestaña y el «Atrás» funciona.
 * «Anterior» y «Siguiente» son siempre el mismo enlace (marcado `aria-disabled` en el borde), así
 * el foco no se pierde al llegar a la primera o la última página. Una página fuera de rango (la
 * dirección vieja o el último precio de la última página que se quitó) lleva a la última.
 */
export function Paginacion({
  nombre,
  pagina,
  porPagina,
  total,
  hrefDe,
}: {
  /** Qué se pagina, para el nombre de la navegación («Páginas de productos»). */
  nombre: string;
  pagina: number;
  porPagina: number;
  total: number;
  hrefDe: (pagina: number) => string;
}) {
  const router = useRouter();
  const paginas = totalPaginas(total, porPagina);
  const fuera = pagina > paginas;
  const hrefUltima = hrefDe(paginas);
  useEffect(() => {
    if (fuera) router.replace(hrefUltima);
  }, [fuera, hrefUltima, router]);
  const desde = total === 0 || fuera ? 0 : (pagina - 1) * porPagina + 1;
  const hasta = fuera ? 0 : Math.min(total, pagina * porPagina);
  return (
    <nav
      aria-label={`Páginas de ${nombre}`}
      className="flex flex-wrap items-center justify-between gap-3"
    >
      <p className="cifra text-[13px] text-suave">
        {total === 0
          ? 'Sin resultados.'
          : fuera
            ? 'Esta página ya no existe; vamos a la última…'
            : `${numero(desde)}–${numero(hasta)} de ${numero(total)} · página ${numero(pagina)} de ${numero(paginas)}`}
      </p>
      <ul className="flex gap-2">
        <li>
          <EnlacePagina
            href={hrefDe(Math.max(1, pagina - 1))}
            activo={pagina > 1 && !fuera}
            rel="prev"
          >
            Anterior
          </EnlacePagina>
        </li>
        <li>
          <EnlacePagina href={hrefDe(pagina + 1)} activo={pagina < paginas} rel="next">
            Siguiente
          </EnlacePagina>
        </li>
      </ul>
    </nav>
  );
}

function EnlacePagina({
  href,
  activo,
  rel,
  children,
}: {
  href: string;
  activo: boolean;
  rel: 'prev' | 'next';
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      rel={activo ? rel : undefined}
      aria-disabled={activo ? undefined : true}
      onClick={(evento) => {
        if (!activo) evento.preventDefault();
      }}
      className={`inline-flex min-h-11 items-center rounded-boton border px-4 text-sm font-semibold ${
        activo
          ? 'border-filete bg-white text-indigo hover:border-indigo hover:bg-lila'
          : 'cursor-not-allowed border-filete bg-white text-suave'
      } ${FOCO}`}
    >
      {children}
    </Link>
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
  tono?: 'neutro' | 'bien' | 'alerta' | 'apagado';
  children: ReactNode;
}) {
  // Diseño `.chip`: píldora sin borde; neu en lila, ok en verde, av en ámbar.
  const tonos = {
    neutro: 'bg-lila text-indigo',
    bien: 'bg-ok-fondo text-ok',
    alerta: 'bg-aviso-fondo text-aviso',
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

/**
 * Filtros de un listado: se aplican al enviar (no al elegir, WCAG 3.2.2) y quedan en la
 * dirección. `alFiltrar` recibe los valores del formulario. Los campos no se controlan: cuando
 * la dirección cambia por fuera («Quitar filtros», «Atrás»), se ponen los `valores` de la
 * dirección en el mismo formulario, sin volver a montarlo (el foco se queda donde estaba).
 */
export function BarraFiltros({
  nombre,
  valores,
  alFiltrar,
  hrefLimpiar,
  hayFiltros,
  children,
}: {
  nombre: string;
  /** Los filtros de la dirección, por `name` de campo. */
  valores: Record<string, string>;
  alFiltrar: (valores: FormData) => void;
  hrefLimpiar: string;
  hayFiltros: boolean;
  children: ReactNode;
}) {
  const formulario = useRef<HTMLFormElement>(null);
  const firma = JSON.stringify(valores);
  useEffect(() => {
    const elementos = formulario.current?.elements;
    if (!elementos) return;
    for (const [clave, valor] of Object.entries(JSON.parse(firma) as Record<string, string>)) {
      const campo = elementos.namedItem(clave);
      if (campo instanceof HTMLInputElement || campo instanceof HTMLSelectElement) {
        campo.value = valor;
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
        alFiltrar(new FormData(evento.currentTarget));
      }}
      // Diseño: los filtros en una fila que se parte sola; la búsqueda, el doble de ancha.
      className="flex flex-wrap items-start gap-3 [&>*]:flex-[1_1_150px] [&>*:first-child]:flex-[2_1_260px]"
    >
      {children}
      <div className="flex flex-none! flex-wrap items-center gap-3 self-start pt-[27px]">
        <Boton type="submit">Filtrar</Boton>
        {hayFiltros ? (
          <Link href={hrefLimpiar} className={`min-h-11 content-center px-1 ${ENLACE}`}>
            Quitar filtros
          </Link>
        ) : null}
      </div>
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
