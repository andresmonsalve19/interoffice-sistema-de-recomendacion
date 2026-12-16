'use client';

import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { enteroDe, pesos, problemaPrecio } from '../lib/catalogo';
import { erroresPorCampo, resultadoDeError } from '../lib/errores';
import { useSesion } from '../lib/sesion';
import { FOCO } from './ui';

/**
 * Precio editable en la celda de una tabla (diseño `.celda-precio` y `.ed input`): se toca el
 * precio, se escribe y Enter guarda (`PUT` a `ruta`); Esc cancela. Al terminar, el foco vuelve al
 * botón del precio. Una sola celda se edita a la vez: la página lleva cuál con `editando`.
 */
export function CeldaPrecio({
  precio,
  ruta,
  nombreCampo,
  nombreBoton,
  editando,
  alEditar,
  alTerminar,
  alGuardar,
  extra,
}: {
  precio: number | null;
  /** Ruta de la API del precio, ya con los segmentos codificados. */
  ruta: string;
  /** Nombre del campo al editar: «Lista 1 de MILO GR». */
  nombreCampo: string;
  /** Nombre del botón: «Cambiar el precio de lista 1 de MILO GR». */
  nombreBoton: string;
  editando: boolean;
  alEditar: () => void;
  alTerminar: () => void;
  alGuardar: (precio: number) => void;
  /** Algo más junto al campo mientras se edita («Quitar» en el detalle de la lista). */
  extra?: ReactNode;
}) {
  const boton = useRef<HTMLButtonElement>(null);
  const volverFoco = useRef(false);

  useEffect(() => {
    if (!editando && volverFoco.current) {
      volverFoco.current = false;
      boton.current?.focus();
    }
  }, [editando]);

  function terminar() {
    volverFoco.current = true;
    alTerminar();
  }

  if (editando) {
    return (
      <EditorCelda
        precio={precio}
        ruta={ruta}
        nombreCampo={nombreCampo}
        alTerminar={terminar}
        alGuardar={alGuardar}
        extra={extra}
      />
    );
  }

  return (
    <button
      ref={boton}
      type="button"
      aria-label={nombreBoton}
      onClick={alEditar}
      className={`cifra min-h-9 w-full cursor-pointer rounded-md px-2 py-1.5 text-right hover:bg-lila ${FOCO}`}
    >
      {precio === null ? (
        <span aria-hidden="true" className="text-suave">
          —
        </span>
      ) : (
        pesos(precio)
      )}
    </button>
  );
}

/** El campo mientras se edita: se monta al abrir, así empieza con el precio y sin errores. */
function EditorCelda({
  precio,
  ruta,
  nombreCampo,
  alTerminar,
  alGuardar,
  extra,
}: {
  precio: number | null;
  ruta: string;
  nombreCampo: string;
  alTerminar: () => void;
  alGuardar: (precio: number) => void;
  extra?: ReactNode;
}) {
  const { pedir } = useSesion();
  const [texto, setTexto] = useState(precio === null ? '' : String(precio));
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const guardandoRef = useRef(false);
  const campo = useRef<HTMLInputElement>(null);
  const id = useId();

  useEffect(() => {
    // Se selecciona para escribir encima del precio de antes.
    campo.current?.focus();
    campo.current?.select();
  }, []);

  async function guardar() {
    if (guardandoRef.current) return;
    const valor = enteroDe(texto);
    const problema = problemaPrecio(valor);
    if (problema || valor === null) {
      setError(problema);
      return;
    }
    if (valor === precio) {
      alTerminar();
      return;
    }
    guardandoRef.current = true;
    setGuardando(true);
    try {
      await pedir(ruta, { metodo: 'PUT', cuerpo: { precio: valor } });
      alGuardar(valor);
      alTerminar();
    } catch (fallo) {
      setError(erroresPorCampo(fallo)['precio'] ?? resultadoDeError(fallo).texto);
      requestAnimationFrame(() => campo.current?.focus());
    } finally {
      guardandoRef.current = false;
      setGuardando(false);
    }
  }

  function tecla(evento: KeyboardEvent<HTMLInputElement>) {
    if (evento.key === 'Enter') {
      evento.preventDefault();
      void guardar();
    } else if (evento.key === 'Escape') {
      // Esc no debe cerrar también un diálogo de atrás.
      evento.preventDefault();
      evento.stopPropagation();
      if (!guardandoRef.current) alTerminar();
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center justify-end gap-1.5">
        <input
          ref={campo}
          aria-label={nombreCampo}
          inputMode="numeric"
          autoComplete="off"
          value={texto}
          readOnly={guardando}
          aria-busy={guardando || undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : `${id}-ayuda`}
          onChange={(evento) => setTexto(evento.target.value)}
          onKeyDown={tecla}
          className="cifra w-[110px] rounded-md border-2 border-indigo bg-white px-2 py-1.5 text-right text-sm font-semibold text-tinta shadow-boton focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-accion-osc"
        />
        {extra}
      </div>
      <span id={`${id}-ayuda`} className="sr-only">
        Enter guarda; Escape cancela. En pesos, sin IVA.
      </span>
      <div role="alert" aria-atomic="true">
        {error ? (
          <p
            id={`${id}-error`}
            className="max-w-48 text-right text-[13px] font-semibold text-error"
          >
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
