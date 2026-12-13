'use client';

import {
  type CarritoCliente,
  type CotizacionCreada,
  type LineaCarritoCliente,
  MAX_UNIDADES_LINEA,
  numeroVisible,
  TASA_IVA,
} from '@interoffice/shared';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { Contacto } from '../../componentes/contacto';
import { Aviso, Boton, Campo, FOCO, RegionMensaje } from '../../componentes/ui';
import { ErrorApi, esError, mensajeDe } from '../../lib/api';
import { bloquea, fijarLinea, pedirCotizacion, rutaPdf, textoLinea } from '../../lib/carrito';
import { pesos } from '../../lib/formato';

/** Lo que dice el PDF de una línea marcada (packages/cotizacion). */
const NOTA_CONFIRMACION = '* Línea sujeta a confirmación de comercial antes de la orden de compra.';

interface Props {
  abierto: boolean;
  carrito: CarritoCliente | null;
  /** El carrito no se pudo leer: se ofrece intentar de nuevo. */
  errorCarga: string | null;
  /** La conversación en curso, para atarla a la cotización (se lee al enviar). */
  leerConversacion: () => string | null;
  alCerrar: () => void;
  alCambiar: (carrito: CarritoCliente) => void;
  alRecargar: () => void;
  /** La sesión venció: se vuelve al inicio. */
  alSinSesion: () => void;
  /** Para el lector de pantalla (la región viva del asesor). */
  anunciar: (texto: string) => void;
}

const esSinSesion = (e: unknown) =>
  esError(e, 'sin_sesion') || (e instanceof ErrorApi && e.estado === 401);

/**
 * El carrito y la cotización (tarea 6.3, ADR-023) en un `dialog` modal nativo, como la
 * comparación: atrapa el foco, cierra con Escape y devuelve el foco al botón que lo abrió. Los
 * precios y los totales son los que devuelve la API con la lista de la sesión; la web solo
 * multiplica el precio de cada línea por su cantidad para mostrarla.
 */
export function Carrito({
  abierto,
  carrito,
  errorCarga,
  leerConversacion,
  alCerrar,
  alCambiar,
  alRecargar,
  alSinSesion,
  anunciar,
}: Props) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const [cambiando, setCambiando] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [correo, setCorreo] = useState('');
  const [errorCorreo, setErrorCorreo] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [creada, setCreada] = useState<CotizacionCreada | null>(null);
  const resultado = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const d = dialogo.current;
    if (!d) return;
    if (abierto && !d.open) d.showModal();
    if (!abierto && d.open) d.close();
  }, [abierto]);

  // Al cerrar se olvida el resultado y los errores: al abrir otra vez se ve el carrito actual.
  const cerrar = () => {
    setError(null);
    setErrorCorreo(null);
    setCreada(null);
    alCerrar();
  };

  useEffect(() => {
    if (creada) resultado.current?.focus();
  }, [creada]);

  async function cambiar(linea: LineaCarritoCliente, cantidad: number) {
    if (cambiando) return;
    setCambiando(linea.id);
    setError(null);
    try {
      const nuevo = await fijarLinea(linea, cantidad);
      setCreada(null);
      alCambiar(nuevo);
      if (cantidad === 0) {
        anunciar(`Se quitó ${linea.nombre} de la cotización.`);
        // El botón enfocado ya no está: el foco vuelve al título del diálogo.
        requestAnimationFrame(() => {
          const enfocado = document.activeElement;
          if (!enfocado || enfocado === document.body || !dialogo.current?.contains(enfocado)) {
            titulo.current?.focus();
          }
        });
      } else anunciar(`${linea.nombre}: ${cantidad} ${cantidad === 1 ? 'unidad' : 'unidades'}.`);
    } catch (e) {
      if (esSinSesion(e)) return alSinSesion();
      setError(mensajeDe(e));
    } finally {
      setCambiando(null);
    }
  }

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enviando || !carrito?.cotizable) return;
    const escribe = carrito.destino.tipo === 'escribir';
    if (escribe && !correo.trim()) {
      setErrorCorreo('Escriba el correo al que enviamos la cotización.');
      return;
    }
    setEnviando(true);
    setError(null);
    setErrorCorreo(null);
    try {
      const nueva = await pedirCotizacion({
        ...(escribe ? { correo } : {}),
        conversacionId: leerConversacion(),
      });
      setCreada(nueva);
      anunciar(
        nueva.correoEnCamino
          ? `Cotización número ${numeroVisible(nueva.numero)} enviada a ${nueva.correo}.`
          : `Cotización número ${numeroVisible(nueva.numero)} guardada; el correo no salió.`,
      );
    } catch (e) {
      if (esSinSesion(e)) return alSinSesion();
      if (e instanceof ErrorApi && e.detalles.some((d) => d.campo === 'correo')) {
        setErrorCorreo(e.message);
      } else setError(mensajeDe(e));
      // Puede que el carrito haya cambiado (otra pestaña o el asesor): se vuelve a leer.
      if (esError(e, 'carrito_no_cotizable')) alRecargar();
    } finally {
      setEnviando(false);
    }
  }

  const lineas = carrito?.lineas ?? [];
  const marcadas = lineas.some((l) => textoLinea(l) !== null);
  const conBloqueo = lineas.some(bloquea);

  return (
    <dialog
      ref={dialogo}
      aria-labelledby={`${id}-titulo`}
      onClose={cerrar}
      className="m-auto w-[calc(100%-2rem)] max-w-2xl rounded-lg bg-white p-0 text-neutral-900 shadow-xl backdrop:bg-neutral-900/50"
    >
      <div className="flex items-center justify-between gap-4 border-b border-neutral-200 px-4 py-3">
        <h2
          ref={titulo}
          id={`${id}-titulo`}
          tabIndex={-1}
          className={`rounded-sm text-lg font-semibold ${FOCO}`}
        >
          Su cotización
        </h2>
        <Boton variante="secundario" onClick={cerrar}>
          Cerrar
        </Boton>
      </div>

      <div className="flex max-h-[80dvh] flex-col gap-4 overflow-y-auto px-4 py-4">
        <RegionMensaje mensaje={error ?? errorCarga} />
        {errorCarga && !carrito ? (
          <div>
            <Boton variante="secundario" onClick={alRecargar}>
              Intentar de nuevo
            </Boton>
          </div>
        ) : null}
        {!carrito && !errorCarga ? <p className="text-neutral-700">Cargando…</p> : null}

        {carrito && lineas.length === 0 ? (
          <p className="text-neutral-800">
            Aún no hay productos. Use «Agregar a la cotización» en un producto recomendado o
            pídaselo al asesor.
          </p>
        ) : null}

        {lineas.length > 0 ? (
          <ul role="list" aria-label="Productos de la cotización" className="flex flex-col gap-3">
            {lineas.map((l) => (
              <li key={l.id}>
                <Linea
                  linea={l}
                  ocupada={cambiando === l.id}
                  bloqueada={cambiando !== null || enviando}
                  alCambiar={(cantidad) => void cambiar(l, cantidad)}
                />
              </li>
            ))}
          </ul>
        ) : null}

        {carrito && lineas.length > 0 ? (
          <>
            <dl className="ml-auto grid w-full max-w-xs grid-cols-[1fr_auto] gap-y-1 tabular-nums [&_dd]:pl-4">
              <dt className="text-neutral-800">Subtotal</dt>
              <dd className="text-right">{pesos(carrito.totales.subtotal)}</dd>
              <dt className="text-neutral-800">IVA {TASA_IVA} %</dt>
              <dd className="text-right">{pesos(carrito.totales.iva)}</dd>
              <dt className="border-t border-neutral-300 pt-1 font-semibold">Total</dt>
              <dd className="border-t border-neutral-300 pt-1 text-right font-semibold">
                {pesos(carrito.totales.total)}
              </dd>
            </dl>
            {conBloqueo ? (
              <p className="text-right text-xs text-neutral-700">
                El subtotal no incluye las líneas sin precio.
              </p>
            ) : null}
            {marcadas ? <p className="text-sm text-neutral-800">{NOTA_CONFIRMACION}</p> : null}
          </>
        ) : null}

        {creada ? (
          <div ref={resultado} tabIndex={-1} className={`rounded-md ${FOCO}`}>
            <Aviso
              tono={creada.correoEnCamino ? 'exito' : 'advertencia'}
              titulo={`Cotización N.º ${numeroVisible(creada.numero)}`}
            >
              <p>
                {creada.correoEnCamino
                  ? `La enviamos a ${creada.correo}. Puede tardar unos minutos en llegar.`
                  : 'Quedó guardada, pero no pudimos enviar el correo. Descárguela aquí o escríbanos.'}
              </p>
              <p className="mt-2">
                <a
                  href={rutaPdf(creada.id)}
                  download
                  className={`font-medium text-sky-800 underline underline-offset-2 hover:text-sky-950 ${FOCO}`}
                >
                  Descargar el PDF
                  <span className="sr-only"> de la cotización {numeroVisible(creada.numero)}</span>
                </a>
              </p>
              {creada.correoEnCamino ? null : <Contacto className="mt-2" />}
            </Aviso>
          </div>
        ) : null}

        {carrito && lineas.length > 0 ? (
          <form onSubmit={(e) => void enviar(e)} noValidate className="flex flex-col gap-3">
            {carrito.destino.tipo === 'registrado' ? (
              <p className="text-sm text-neutral-800">
                La enviamos a su correo registrado:{' '}
                <span className="font-medium break-all">{carrito.destino.correo}</span>
              </p>
            ) : (
              <Campo
                etiqueta="Correo para recibir la cotización"
                type="email"
                inputMode="email"
                autoComplete="email"
                maxLength={254}
                value={correo}
                readOnly={enviando}
                error={errorCorreo}
                ayuda="Le enviamos el PDF a este correo."
                onChange={(e) => setCorreo(e.target.value)}
              />
            )}
            {!carrito.cotizable ? (
              <p id={`${id}-bloqueo`} className="text-sm font-medium text-red-800">
                Quite las líneas marcadas para enviar la cotización.
              </p>
            ) : null}
            <div>
              <Boton
                type="submit"
                ocupado={enviando}
                textoOcupado="Enviando…"
                aria-disabled={!carrito.cotizable || undefined}
                aria-describedby={carrito.cotizable ? undefined : `${id}-bloqueo`}
              >
                {creada ? 'Enviar otra vez' : 'Enviar cotización'}
              </Boton>
            </div>
          </form>
        ) : null}
      </div>
    </dialog>
  );
}

/** Una línea: nombre, referencia, precio de la lista, cantidad y su valor. */
function Linea({
  linea,
  ocupada,
  bloqueada,
  alCambiar,
}: {
  linea: LineaCarritoCliente;
  /** Se está guardando un cambio de esta línea. */
  ocupada: boolean;
  /** Se guarda otro cambio o se envía: no se acepta otro a la vez. */
  bloqueada: boolean;
  alCambiar: (cantidad: number) => void;
}) {
  const id = useId();
  const [borrador, setBorrador] = useState(String(linea.cantidad));
  // Si la cantidad cambia desde la API (el asesor u otra pestaña), el campo la sigue.
  const [vista, setVista] = useState(linea.cantidad);
  if (vista !== linea.cantidad) {
    setVista(linea.cantidad);
    setBorrador(String(linea.cantidad));
  }
  const nota = textoLinea(linea);
  const bloquear = bloquea(linea);

  const confirmar = () => {
    const valor = Number.parseInt(borrador, 10);
    if (!Number.isFinite(valor) || valor < 1) {
      setBorrador(String(linea.cantidad));
      return;
    }
    const cantidad = Math.min(valor, MAX_UNIDADES_LINEA);
    if (cantidad !== linea.cantidad) alCambiar(cantidad);
    else setBorrador(String(cantidad));
  };

  const sinAccion = bloqueada || undefined;
  return (
    <article
      aria-labelledby={`${id}-nombre`}
      aria-busy={ocupada || undefined}
      className={`flex flex-col gap-2 rounded-md border p-3 ${bloquear ? 'border-red-700' : nota ? 'border-amber-700' : 'border-neutral-300'}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 id={`${id}-nombre`} className="font-semibold break-words">
          {linea.nombre}
          {nota ? (
            <span aria-hidden="true" className="ml-1">
              *
            </span>
          ) : null}
        </h3>
        <p className="font-semibold tabular-nums">
          {linea.precioSinIva === null ? (
            <span className="text-sm font-medium text-neutral-800">Precio a consultar</span>
          ) : (
            pesos(linea.precioSinIva * linea.cantidad)
          )}
        </p>
      </div>
      <p className="text-sm break-words text-neutral-700">
        {linea.tipo === 'paquete' ? 'Paquete: ' : 'Referencia '}
        {linea.referencia}
        {linea.codigo ? (
          <>
            {' '}
            <span aria-hidden="true">·</span> Código{' '}
            <span className="whitespace-nowrap">{linea.codigo}</span>
          </>
        ) : null}
        {linea.precioSinIva === null ? null : (
          <>
            {' '}
            <span aria-hidden="true">·</span>{' '}
            <span className="whitespace-nowrap">{pesos(linea.precioSinIva)} + IVA c/u</span>
          </>
        )}
      </p>
      {nota ? (
        <p className={`text-sm font-medium ${bloquear ? 'text-red-800' : 'text-amber-950'}`}>
          <span className="sr-only">Nota: </span>
          {nota}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Boton
          variante="secundario"
          aria-disabled={sinAccion ?? (linea.cantidad <= 1 || undefined)}
          aria-label={`Quitar una unidad de ${linea.nombre}`}
          onClick={() => {
            if (!bloqueada && linea.cantidad > 1) alCambiar(linea.cantidad - 1);
          }}
        >
          <span aria-hidden="true">−</span>
        </Boton>
        <label htmlFor={`${id}-cantidad`} className="sr-only">
          Cantidad de {linea.nombre}
        </label>
        <input
          id={`${id}-cantidad`}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          maxLength={4}
          value={borrador}
          readOnly={bloqueada}
          onChange={(e) => setBorrador(e.target.value.replace(/\D/g, ''))}
          onBlur={confirmar}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              confirmar();
            }
          }}
          className={`min-h-11 w-20 rounded-md border border-neutral-500 bg-white px-2 text-center text-base tabular-nums read-only:bg-neutral-100 ${FOCO}`}
        />
        <Boton
          variante="secundario"
          aria-disabled={sinAccion ?? (linea.cantidad >= MAX_UNIDADES_LINEA || undefined)}
          aria-label={`Agregar una unidad de ${linea.nombre}`}
          onClick={() => {
            if (!bloqueada && linea.cantidad < MAX_UNIDADES_LINEA) alCambiar(linea.cantidad + 1);
          }}
        >
          <span aria-hidden="true">+</span>
        </Boton>
        <Boton
          variante="enlace"
          aria-disabled={sinAccion}
          onClick={() => {
            if (!bloqueada) alCambiar(0);
          }}
        >
          Quitar<span className="sr-only"> {linea.nombre}</span>
        </Boton>
        {ocupada ? <span className="text-sm text-neutral-700">Guardando…</span> : null}
      </div>
    </article>
  );
}
