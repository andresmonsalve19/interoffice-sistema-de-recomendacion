'use client';

import { type CSSProperties, type RefObject, useEffect, useState } from 'react';

export type Bordes = {
  /** El contenido no cabe y se desliza a los lados. */
  desborda: boolean;
  /** Queda contenido oculto a la izquierda (ya se deslizó). */
  izquierda: boolean;
  /** Queda contenido oculto a la derecha. */
  derecha: boolean;
};

const SIN_DESBORDE: Bordes = { desborda: false, izquierda: false, derecha: false };

/**
 * Lo que queda oculto a cada lado de un contenedor que se desliza: con eso se pinta la pista de
 * que hay más (sombra o desvanecido en el borde). Se mide al cambiar de tamaño y al deslizar.
 */
export function useBordesOcultos(ref: RefObject<HTMLElement | null>): Bordes {
  const [bordes, setBordes] = useState<Bordes>(SIN_DESBORDE);
  useEffect(() => {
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
  const mascara = `linear-gradient(to right, ${izquierda ? 'transparent, #000 40px' : '#000'}, ${
    derecha ? '#000 calc(100% - 40px), transparent' : '#000'
  })`;
  return { maskImage: mascara, WebkitMaskImage: mascara };
}
