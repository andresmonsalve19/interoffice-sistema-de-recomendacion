'use client';

import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { enteroDe, pesos, problemaPrecio } from '../lib/catalogo';
import { useEnvio } from '../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../lib/errores';
import { useSesion } from '../lib/sesion';
import { SinDato } from './tabla';
import { Boton, FOCO } from './ui';

type Modo = 'viendo' | 'editando' | 'quitando';

/**
 * Precio de un producto o paquete en una lista, editable en la misma celda
 * (`PUT`/`DELETE listas/:id/productos/:productoId`, o `…/paquetes/…`). Precios en pesos sin IVA.
 * Al terminar, el foco vuelve al botón que abrió la edición.
 */
export function EditorPrecio({
  descripcion,
  precio,
  ruta,
  alCambiar,
}: {
  /** Para nombrar los controles: «Prisma en la lista 2». */
  descripcion: string;
  precio: number | null;
  /** Ruta de la API del precio, ya con los segmentos codificados. */
  ruta: string;
  alCambiar: (precio: number | null, mensaje: string) => void;
}) {
  const { pedir } = useSesion();
  const [modo, setModo] = useState<Modo>('viendo');
  const [texto, setTexto] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { ocupado, ejecutar } = useEnvio();
  const campo = useRef<HTMLInputElement>(null);
  const botonCambiar = useRef<HTMLButtonElement>(null);
  const volverFoco = useRef(false);
  const id = useId();
  const idError = `${id}-error`;

  useEffect(() => {
    if (modo === 'editando') campo.current?.focus();
    else if (modo === 'viendo' && volverFoco.current) {
      volverFoco.current = false;
      botonCambiar.current?.focus();
    }
  }, [modo]);

  function cerrar() {
    volverFoco.current = true;
    setError(null);
    setModo('viendo');
  }

  function guardar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    void ejecutar(async () => {
      const valor = enteroDe(texto);
      const problema = problemaPrecio(valor);
      if (problema || valor === null) {
        setError(problema);
        campo.current?.focus();
        return;
      }
      try {
        await pedir(ruta, { metodo: 'PUT', cuerpo: { precio: valor } });
        alCambiar(valor, `Precio de ${descripcion} guardado: ${pesos(valor)} sin IVA.`);
        cerrar();
      } catch (fallo) {
        setError(erroresPorCampo(fallo)['precio'] ?? resultadoDeError(fallo).texto);
        campo.current?.focus();
      }
    });
  }

  function quitar() {
    void ejecutar(async () => {
      try {
        await pedir(ruta, { metodo: 'DELETE' });
        alCambiar(null, `Precio de ${descripcion} quitado.`);
        cerrar();
      } catch (fallo) {
        setError(resultadoDeError(fallo).texto);
      }
    });
  }

  if (modo === 'editando') {
    return (
      <form onSubmit={guardar} noValidate className="flex flex-wrap items-start justify-end gap-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-campo`} className="sr-only">
            Precio de {descripcion}, en pesos sin IVA
          </label>
          <input
            id={`${id}-campo`}
            ref={campo}
            inputMode="numeric"
            autoComplete="off"
            value={texto}
            onChange={(evento) => setTexto(evento.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? idError : undefined}
            className={`min-h-11 w-36 rounded-md border bg-white px-3 py-2 text-right text-base tabular-nums ${
              error ? 'border-red-700' : 'border-neutral-500'
            } ${FOCO}`}
          />
          {/* Siempre montada: el error se anuncia aunque el foco ya esté en el campo. */}
          <div role="alert" aria-atomic="true">
            {error ? (
              <p id={idError} className="max-w-56 text-left text-sm font-medium text-red-800">
                {error}
              </p>
            ) : null}
          </div>
        </div>
        <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
          Guardar
        </Boton>
        <Boton
          variante="secundario"
          aria-disabled={ocupado || undefined}
          onClick={() => {
            if (!ocupado) cerrar();
          }}
        >
          Cancelar
        </Boton>
      </form>
    );
  }

  if (modo === 'quitando') {
    return (
      <div
        role="group"
        aria-labelledby={`${id}-pregunta`}
        className="flex flex-wrap items-center justify-end gap-2"
      >
        <p id={`${id}-pregunta`} className="text-sm text-neutral-900">
          ¿Quitar el precio de {descripcion}?
        </p>
        <Boton variante="peligro" ocupado={ocupado} textoOcupado="Quitando…" onClick={quitar}>
          Sí, quitar
        </Boton>
        <BotonCancelarQuitar
          ocupado={ocupado}
          alCancelar={() => {
            if (!ocupado) cerrar();
          }}
        />
        <div role="alert" aria-atomic="true" className="w-full">
          {error ? <p className="text-right text-sm font-medium text-red-800">{error}</p> : null}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <span className="tabular-nums">
        {precio === null ? <SinDato texto="Sin precio" /> : pesos(precio)}
      </span>
      <Boton
        ref={botonCambiar}
        variante="enlace"
        onClick={() => {
          setTexto(precio === null ? '' : String(precio));
          setError(null);
          setModo('editando');
        }}
      >
        {precio === null ? 'Poner precio' : 'Cambiar'}
        <span className="sr-only"> de {descripcion}</span>
      </Boton>
      {precio === null ? null : (
        <Boton variante="enlace" onClick={() => setModo('quitando')}>
          Quitar<span className="sr-only"> el precio de {descripcion}</span>
        </Boton>
      )}
    </div>
  );
}

/** «Cancelar» de la confirmación: recibe el foco al aparecer (la opción segura). */
function BotonCancelarQuitar({
  ocupado,
  alCancelar,
}: {
  ocupado: boolean;
  alCancelar: () => void;
}) {
  const boton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    boton.current?.focus();
  }, []);
  return (
    <Boton
      ref={boton}
      variante="secundario"
      aria-disabled={ocupado || undefined}
      onClick={alCancelar}
    >
      Cancelar
    </Boton>
  );
}
