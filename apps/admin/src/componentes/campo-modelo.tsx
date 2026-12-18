'use client';

import { type KeyboardEvent, useEffect, useId, useState } from 'react';
import { useConsulta } from '../lib/datos';
import {
  AYUDA_MODELO,
  esProveedor,
  filtrarModelos,
  type ListaModelos,
  type ListaReferencia,
  NOMBRE_PROVEEDOR,
  type OpcionModelo,
  type ReferenciaModelo,
  vistaCampoModelo,
} from '../lib/ia';
import { AYUDA, ERROR, ETIQUETA, FOCO } from './ui';

const ORIGEN: Record<OpcionModelo['origen'], string | null> = {
  clave: null,
  referencia: 'de la lista de precios',
  ambas: 'su clave y la lista de precios',
};

/**
 * El modelo de un formulario: un campo con buscador (combobox de la WAI-ARIA, con lista) con los
 * modelos que la clave guardada del proveedor puede usar (context/12 B79) y, si `conReferencia`,
 * los de la lista pública de precios (ADR-048). Se puede usar un modelo que no esté («Otro»: la
 * última opción). Sin lista, el campo sirve igual para escribir el nombre.
 */
export function CampoModelo({
  etiqueta,
  name,
  proveedor,
  value,
  onChange,
  error,
  ayuda = AYUDA_MODELO,
  conReferencia = false,
  alElegirReferencia,
}: {
  etiqueta: string;
  name: string;
  /** El proveedor elegido en el formulario; vacío si aún no hay. */
  proveedor: string;
  value: string;
  onChange: (modelo: string) => void;
  error: string | null;
  ayuda?: string;
  /** Suma los modelos de la lista pública de precios (el formulario de un precio). */
  conReferencia?: boolean;
  /** Al quedar elegido un modelo con precio de referencia (para llenar las cifras). */
  alElegirReferencia?: (referencia: ReferenciaModelo) => void;
}) {
  const valido = esProveedor(proveedor);
  const consulta = useConsulta<ListaModelos>(valido ? `ia/modelos?proveedor=${proveedor}` : null);
  const referencia = useConsulta<ListaReferencia>(
    valido && conReferencia ? `ia/precios/referencia?proveedor=${proveedor}` : null,
  );
  const vista = vistaCampoModelo({
    proveedor,
    datos: consulta.datos,
    falloCarga: consulta.error !== null,
    referencia: conReferencia
      ? { datos: referencia.datos, fallo: referencia.error !== null }
      : undefined,
  });

  const id = useId();
  const idLista = `${id}-lista`;
  const idAyuda = `${id}-ayuda`;
  const idError = `${id}-error`;
  const idOpcion = (i: number) => `${id}-opcion-${i}`;
  const [abierta, setAbierta] = useState(false);
  // Lo que se busca: vacío al abrir con la flecha o el clic (se ven todas), el texto al escribir.
  const [busqueda, setBusqueda] = useState('');
  const [activa, setActiva] = useState(-1);

  const enLista = vista.tipo === 'lista';
  const opciones = enLista ? vista.opciones : [];
  const halladas = filtrarModelos(opciones, busqueda);
  // Cuántas coinciden en total: la lista muestra las primeras y pide escribir para ver las demás.
  const coincidencias = filtrarModelos(opciones, busqueda, Infinity).length;
  const texto = value.trim();
  // La última opción, «Otro»: usar lo escrito aunque no esté en la lista.
  const conOtro = texto !== '' && !opciones.some((o) => o.modelo === texto);
  const total = halladas.length + (conOtro ? 1 : 0);
  const mostrar = abierta && enLista && total > 0;

  /** Cambia el modelo y, si tiene precio de referencia, lo avisa al formulario. */
  function cambiarModelo(modelo: string) {
    onChange(modelo);
    const ref = referencia.datos?.modelos.find((m) => m.modelo === modelo.trim());
    if (ref && alElegirReferencia) alElegirReferencia(ref);
  }

  // Con el foco virtual (`aria-activedescendant`) el navegador no desplaza la lista: se lleva a la
  // vista la opción marcada con las flechas.
  useEffect(() => {
    if (!mostrar || activa < 0) return;
    document.getElementById(`${id}-opcion-${activa}`)?.scrollIntoView({ block: 'nearest' });
  }, [mostrar, activa, id]);

  function cerrar() {
    setAbierta(false);
    setActiva(-1);
  }

  function elegir(indice: number) {
    const opcion = halladas[indice];
    if (opcion) cambiarModelo(opcion.modelo);
    cerrar();
  }

  function tecla(evento: KeyboardEvent<HTMLInputElement>) {
    if (!enLista) return;
    const todas = filtrarModelos(opciones, '').length + (conOtro ? 1 : 0);
    switch (evento.key) {
      case 'ArrowDown':
        evento.preventDefault();
        if (!abierta) {
          setBusqueda('');
          setAbierta(true);
          // Alt + flecha abre sin marcar ninguna (patrón de la WAI-ARIA).
          setActiva(evento.altKey || todas === 0 ? -1 : 0);
        } else if (total > 0) {
          setActiva((a) => (a + 1) % total);
        }
        return;
      case 'ArrowUp':
        evento.preventDefault();
        if (!abierta) {
          setBusqueda('');
          setAbierta(true);
          setActiva(todas - 1);
        } else if (total > 0) {
          setActiva((a) => (a <= 0 ? total - 1 : a - 1));
        }
        return;
      case 'Enter':
        // Solo con una opción marcada: si no, Enter envía el formulario como siempre.
        if (mostrar && activa >= 0) {
          evento.preventDefault();
          elegir(activa);
        }
        return;
      case 'Escape':
        // Con la lista abierta, Escape solo la cierra (no la ventana que contiene el campo).
        if (mostrar) {
          evento.preventDefault();
          evento.stopPropagation();
          cerrar();
        }
        return;
    }
  }

  const nombre = valido ? NOMBRE_PROVEEDOR[proveedor] : '';
  const ayudaFinal = enLista
    ? [
        opciones.length > 0
          ? `Escriba parte del nombre para buscarlo o use la flecha abajo para ver la lista de ${nombre}. Si no está, escríbalo completo.`
          : null,
        vista.aviso,
        ayuda,
      ]
        .filter(Boolean)
        .join(' ')
    : ayuda;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={ETIQUETA}>
        {etiqueta}
      </label>
      <div className="relative">
        <input
          id={id}
          name={name}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={mostrar}
          aria-controls={idLista}
          aria-activedescendant={mostrar && activa >= 0 ? idOpcion(activa) : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={[idAyuda, error ? idError : null].filter(Boolean).join(' ')}
          disabled={!enLista}
          placeholder={enLista ? 'Buscar o escribir el modelo' : vista.texto}
          maxLength={100}
          autoComplete="off"
          spellCheck={false}
          value={enLista ? value : ''}
          onChange={(e) => {
            cambiarModelo(e.target.value);
            setBusqueda(e.target.value);
            setAbierta(true);
            setActiva(-1);
          }}
          onKeyDown={tecla}
          onClick={() => {
            if (abierta) {
              cerrar();
            } else {
              setBusqueda('');
              setAbierta(true);
            }
          }}
          onBlur={cerrar}
          className={`min-h-[46px] w-full rounded-campo border-[1.5px] bg-white py-2.5 pr-10 pl-3 font-mono text-[15px] leading-snug text-tinta placeholder:font-sans placeholder:text-suave disabled:bg-arena-media ${
            error ? 'border-error' : 'border-borde-campo'
          } ${FOCO}`}
        />
        {/* La flecha del diseño de los desplegables: con el teclado, la flecha abajo abre. */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-4 size-2 -translate-y-3/4 rotate-45 border-r-2 border-b-2 border-tinta-media"
        />
      </div>
      {/* En el flujo y no flotando: dentro de una ventana con desplazamiento no se recorta. */}
      <ul
        id={idLista}
        role="listbox"
        aria-label={nombre ? `Modelos de ${nombre}` : 'Modelos del proveedor'}
        hidden={!mostrar}
        className="m-0 max-h-64 list-none overflow-y-auto rounded-campo border border-filete bg-white p-1 shadow-sm"
      >
        {mostrar
          ? halladas.map((opcion, i) => (
              <li
                key={opcion.modelo}
                id={idOpcion(i)}
                role="option"
                aria-selected={opcion.modelo === texto}
                // Sin quitarle el foco al campo al hacer clic.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => elegir(i)}
                className={`flex cursor-pointer flex-wrap items-baseline justify-between gap-x-3 rounded-md px-2.5 py-2 ${
                  i === activa ? 'bg-lila text-indigo-osc' : 'hover:bg-arena'
                }`}
              >
                <span className="font-mono text-[14px] break-all">{opcion.modelo}</span>
                {ORIGEN[opcion.origen] ? (
                  <span className="text-xs text-suave">{ORIGEN[opcion.origen]}</span>
                ) : null}
              </li>
            ))
          : null}
        {mostrar && conOtro ? (
          <li
            id={idOpcion(halladas.length)}
            role="option"
            aria-selected={false}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => elegir(halladas.length)}
            className={`cursor-pointer rounded-md px-2.5 py-2 text-[14px] ${
              activa === halladas.length ? 'bg-lila text-indigo-osc' : 'hover:bg-arena'
            }`}
          >
            Otro: usar <span className="font-mono break-all">«{texto}»</span>
          </li>
        ) : null}
      </ul>
      {mostrar && coincidencias > halladas.length ? (
        <p className={AYUDA}>
          Se ven {halladas.length} de {coincidencias}: escriba parte del nombre para ver los demás.
        </p>
      ) : null}
      <p role="status" className="sr-only">
        {mostrar && busqueda.trim()
          ? `${halladas.length} ${halladas.length === 1 ? 'modelo' : 'modelos'} con «${busqueda.trim()}».`
          : ''}
      </p>
      <p id={idAyuda} className={AYUDA}>
        {ayudaFinal}
      </p>
      {error ? (
        <p id={idError} className={ERROR}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
