'use client';

import { useId, useRef, useState } from 'react';
import { problemaImagen, TIPOS_IMAGEN } from '../lib/imagen';
import { AYUDA, Boton, ERROR } from './ui';

/**
 * Elegir la imagen de un producto que todavía no existe, con su vista previa. La vista previa va
 * como `data:` (la CSP del panel no admite `blob:`). Se sube después de crear el producto.
 */
export function CampoImagen({
  imagen,
  alCambiar,
  soloLectura,
}: {
  imagen: File | null;
  alCambiar: (imagen: File | null) => void;
  soloLectura: boolean;
}) {
  const id = useId();
  const archivo = useRef<HTMLInputElement>(null);
  const botones = useRef<HTMLDivElement>(null);
  const [previa, setPrevia] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function elegir(elegido: File) {
    const problema = problemaImagen(elegido);
    setError(problema);
    // Con un archivo que no sirve se conserva el que ya estaba.
    if (problema) return;
    alCambiar(elegido);
    const lector = new FileReader();
    lector.onload = () => setPrevia(typeof lector.result === 'string' ? lector.result : null);
    lector.readAsDataURL(elegido);
  }

  function abrir() {
    if (soloLectura || !archivo.current) return;
    archivo.current.value = '';
    archivo.current.click();
  }

  return (
    <div role="group" aria-labelledby={`${id}-etiqueta`} className="flex flex-col gap-1.5">
      <span id={`${id}-etiqueta`} className="text-sm font-semibold text-tinta">
        Imagen (opcional)
      </span>
      <div className="flex flex-wrap items-center gap-4">
        <span className="flex size-[104px] flex-none items-center justify-center overflow-hidden rounded-lg border border-dashed border-borde-campo bg-sol text-center text-[13px] text-suave">
          {imagen && previa ? (
            // eslint-disable-next-line @next/next/no-img-element -- es el archivo elegido, en memoria.
            <img
              src={previa}
              alt="Vista previa de la imagen elegida"
              className="size-full object-contain"
            />
          ) : (
            'Sin imagen'
          )}
        </span>
        <div className="flex min-w-0 flex-[1_1_220px] flex-col gap-2">
          <div ref={botones} className="flex flex-wrap gap-2">
            <Boton
              variante="secundario"
              tamano="chico"
              onClick={abrir}
              aria-disabled={soloLectura || undefined}
              aria-describedby={`${id}-ayuda${error ? ` ${id}-error` : ''}`}
            >
              {imagen ? 'Cambiar la imagen' : 'Subir una imagen'}
            </Boton>
            {imagen ? (
              <Boton
                variante="suave"
                tamano="chico"
                aria-disabled={soloLectura || undefined}
                onClick={() => {
                  if (soloLectura) return;
                  alCambiar(null);
                  setPrevia(null);
                  setError(null);
                  requestAnimationFrame(() => botones.current?.querySelector('button')?.focus());
                }}
              >
                Quitar la imagen
              </Boton>
            ) : null}
          </div>
          <p role="status" className="text-sm break-all text-tinta empty:hidden">
            {imagen ? imagen.name : ''}
          </p>
          <p id={`${id}-ayuda`} className={AYUDA}>
            JPG, PNG o WebP de hasta 5 MB. Será la principal; en la ficha puede agregar más.
          </p>
          <p id={`${id}-error`} role="alert" className={`${ERROR} empty:hidden`}>
            {error ?? ''}
          </p>
        </div>
      </div>
      <input
        ref={archivo}
        type="file"
        accept={TIPOS_IMAGEN}
        hidden
        tabIndex={-1}
        aria-hidden="true"
        onChange={(evento) => {
          const elegido = evento.target.files?.[0];
          if (elegido) elegir(elegido);
        }}
      />
    </div>
  );
}
