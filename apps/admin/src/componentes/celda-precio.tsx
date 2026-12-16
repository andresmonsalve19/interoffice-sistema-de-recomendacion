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
  alFallar,
  alto = 36,
}: {
  precio: number | null;
  /** Ruta de la API del precio, ya con los segmentos codificados. */
  ruta: string;
  /** Nombre del campo al editar: «Lista 1 de MILO GR». */
  nombreCampo: string;
  /**
   * Lo que hace el botón, para el lector de pantalla: «Cambiar el precio de lista 1 de MILO GR».
   * Va después del precio visible, que sigue siendo parte del nombre (WCAG 2.5.3).
   */
  nombreBoton: string;
  editando: boolean;
  alEditar: () => void;
  alTerminar: () => void;
  alGuardar: (precio: number) => void;
  /** Algo más junto al campo mientras se edita («Quitar» en el detalle de la lista). */
  extra?: ReactNode;
  /** El guardado falló cuando el campo ya se había cerrado (se abrió otra celda): la página avisa. */
  alFallar?: (texto: string) => void;
  /** Alto del botón: 36 px en Productos y 44 en el detalle de la lista (diseño `.celda-precio`). */
  alto?: 36 | 44;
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
        {...(alFallar ? { alFallar } : {})}
      />
    );
  }

  return (
    <button
      ref={boton}
      type="button"
      onClick={alEditar}
      className={`cifra ${alto === 44 ? 'min-h-11' : 'min-h-9 pointer-coarse:min-h-11'} w-full cursor-pointer rounded-md px-2 py-1.5 text-right hover:bg-lila ${FOCO}`}
    >
      {precio === null ? (
        <>
          <span aria-hidden="true" className="text-suave">
            —
          </span>
          <span className="sr-only">Sin precio</span>
        </>
      ) : (
        pesos(precio)
      )}
      <span className="sr-only">. {nombreBoton}</span>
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
  alFallar,
}: {
  precio: number | null;
  ruta: string;
  nombreCampo: string;
  alTerminar: () => void;
  alGuardar: (precio: number) => void;
  extra?: ReactNode;
  alFallar?: (texto: string) => void;
}) {
  const { pedir } = useSesion();
  const [texto, setTexto] = useState(precio === null ? '' : String(precio));
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const guardandoRef = useRef(false);
  const campo = useRef<HTMLInputElement>(null);
  const id = useId();

  const montado = useRef(true);

  useEffect(() => {
    montado.current = true;
    // Se selecciona para escribir encima del precio de antes.
    campo.current?.focus();
    campo.current?.select();
    return () => {
      montado.current = false;
    };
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
      const texto = erroresPorCampo(fallo)['precio'] ?? resultadoDeError(fallo).texto;
      if (!montado.current) {
        // Ya se abrió otra celda: el error no puede perderse en un campo que no existe.
        alFallar?.(`${nombreCampo}: no se guardó. ${texto}`);
        return;
      }
      setError(texto);
      requestAnimationFrame(() => campo.current?.focus());
    } finally {
      guardandoRef.current = false;
      if (montado.current) setGuardando(false);
    }
  }

  function tecla(evento: KeyboardEvent<HTMLInputElement>) {
    if (evento.key === 'Escape') {
      // Esc no debe cerrar también un diálogo de atrás.
      evento.preventDefault();
      evento.stopPropagation();
      if (!guardandoRef.current) alTerminar();
    }
  }

  return (
    // Un formulario: Enter (o «Listo» del teclado del celular) lo envía.
    <form
      noValidate
      onSubmit={(evento) => {
        evento.preventDefault();
        void guardar();
      }}
      className="flex w-full flex-col items-end"
    >
      {/* El campo toma el ancho de la columna, hasta 110 px (diseño): la tabla no se mueve al editar. */}
      <div className="flex w-full items-center justify-end gap-1.5">
        <input
          ref={campo}
          enterKeyHint="done"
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
          className="cifra w-full max-w-[110px] min-w-[72px] rounded-md border-2 border-indigo bg-white px-2 py-1.5 text-right text-sm font-semibold text-tinta shadow-boton focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-accion-osc pointer-coarse:text-base"
        />
        {extra}
      </div>
      {/* En pantallas táctiles no hay Enter ni Esc a la mano: botones a la vista. */}
      <div className="hidden gap-1 pointer-coarse:mt-1 pointer-coarse:flex">
        <button
          type="submit"
          className={`min-h-11 rounded-boton px-3 text-sm font-semibold text-indigo hover:bg-lila ${FOCO}`}
        >
          {guardando ? 'Guardando…' : 'Guardar'}
        </button>
        <button
          type="button"
          onClick={() => {
            if (!guardandoRef.current) alTerminar();
          }}
          className={`min-h-11 rounded-boton px-3 text-sm font-semibold text-indigo hover:bg-lila ${FOCO}`}
        >
          Cancelar
        </button>
      </div>
      <span id={`${id}-ayuda`} className="sr-only">
        Enter guarda; Escape cancela. En pesos, sin IVA.
      </span>
      <div role="alert" aria-atomic="true">
        {error ? (
          <p
            id={`${id}-error`}
            className="mt-1 max-w-48 text-right text-[13px] font-semibold text-error"
          >
            {error}
          </p>
        ) : null}
      </div>
    </form>
  );
}
