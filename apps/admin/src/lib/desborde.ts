'use client';

import { type CSSProperties, type RefObject, useLayoutEffect, useState } from 'react';

export type Bordes = {
  /** El contenido no cabe y se desliza a los lados. */
  desborda: boolean;
  /** Queda contenido oculto a la izquierda (ya se deslizó). */
  izquierda: boolean;
  /** Queda contenido oculto a la derecha. */
  derecha: boolean;
};

const SIN_DESBORDE: Bordes = { desborda: false, izquierda: false, derecha: false };

/** Ancho del desvanecido del borde; también el margen que se deja al llevar algo a la vista. */
export const BORDE_DESVANECIDO = 40;

/**
 * Lo que queda oculto a cada lado de un contenedor que se desliza: con eso se pinta la pista de
 * que hay más (sombra o desvanecido en el borde). Se mide antes de pintar (sin saltos), al cambiar
 * de tamaño y al deslizar.
 *
 * Límite: observa el elemento y los hijos que tiene al montarse. Sirve para contenedores estables
 * (una tabla, una lista fija de pestañas); si los hijos cambian o el elemento se vuelve a montar,
 * hay que ampliarlo (por ejemplo, con un `MutationObserver`).
 */
export function useBordesOcultos(ref: RefObject<HTMLElement | null>): Bordes {
  const [bordes, setBordes] = useState<Bordes>(SIN_DESBORDE);
  useLayoutEffect(() => {
    const elemento = ref.current;
    if (!elemento) return;
    const medir = () => {
      const resto = elemento.scrollWidth - elemento.clientWidth - elemento.scrollLeft;
      const nuevos: Bordes = {
        desborda: elemento.scrollWidth > elemento.clientWidth + 1,
        izquierda: elemento.scrollLeft > 1,
        derecha: resto > 1,
      };
      setBordes((antes) =>
        antes.desborda === nuevos.desborda &&
        antes.izquierda === nuevos.izquierda &&
        antes.derecha === nuevos.derecha
          ? antes
          : nuevos,
      );
    };
    medir();
    const observador = new ResizeObserver(medir);
    observador.observe(elemento);
    for (const hijo of elemento.children) observador.observe(hijo);
    elemento.addEventListener('scroll', medir, { passive: true });
    return () => {
      observador.disconnect();
      elemento.removeEventListener('scroll', medir);
    };
  }, [ref]);
  return bordes;
}

/** Desvanece el borde donde queda contenido oculto (para filas de pestañas). */
export function mascaraDeBordes({ izquierda, derecha }: Bordes): CSSProperties | undefined {
  if (!izquierda && !derecha) return undefined;
  const b = BORDE_DESVANECIDO;
  const mascara = `linear-gradient(to right, ${izquierda ? `transparent, #000 ${b}px` : '#000'}, ${
    derecha ? `#000 calc(100% - ${b}px), transparent` : '#000'
  })`;
  return { maskImage: mascara, WebkitMaskImage: mascara };
}

/**
 * Desliza la fila para que se vea entero `hijo`, sin mover la página. Deja el margen del
 * desvanecido del lado donde todavía queda contenido, para que no quede bajo él.
 */
export function llevarALaVista(contenedor: HTMLElement, hijo: HTMLElement): void {
  if (contenedor.scrollWidth <= contenedor.clientWidth) return;
  const izquierda = hijo.offsetLeft - contenedor.offsetLeft;
  const derecha = izquierda + hijo.offsetWidth;
  const margenIzq = izquierda > 0 ? BORDE_DESVANECIDO : 0;
  const margenDer = derecha < contenedor.scrollWidth ? BORDE_DESVANECIDO : 0;
  if (izquierda - margenIzq < contenedor.scrollLeft) {
    contenedor.scrollLeft = Math.max(0, izquierda - margenIzq);
  } else if (derecha + margenDer > contenedor.scrollLeft + contenedor.clientWidth) {
    contenedor.scrollLeft = derecha + margenDer - contenedor.clientWidth;
  }
}
