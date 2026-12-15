'use client';

import {
  type CarritoCliente,
  type CotizacionCreada,
  type LineaCarritoCliente,
  MAX_UNIDADES_LINEA,
  NOTA_CONFIRMACION,
  numeroVisible,
  TASA_IVA,
} from '@interoffice/shared';
import { type FormEvent, memo, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Contacto } from '../../componentes/contacto';
import { Aviso, Boton, Campo, FOCO, RegionMensaje } from '../../componentes/ui';
import { ErrorApi, esError, mensajeDe } from '../../lib/api';
import { bloquea, descargarPdf, fijarLinea, pedirCotizacion, textoLinea } from '../../lib/carrito';
import { pesos } from '../../lib/formato';

const MINIMO_UNA = 'Lleva una unidad. Para quitarlo use «Quitar».';

const CANTIDAD_INVALIDA = `Escriba una cantidad de 1 a ${MAX_UNIDADES_LINEA.toLocaleString('es-CO')}. Para quitarlo use «Quitar».`;

/** Solo la línea que pasa del stock lleva el asterisco y la nota del PDF; las que bloquean, no. */
const sujetaAConfirmar = (l: LineaCarritoCliente) => l.motivo === 'SOBRE_STOCK' && !bloquea(l);

const lista = new Intl.ListFormat('es', { type: 'conjunction' });

/** Resultado de un cambio de cantidad: si no se guardó, la línea vuelve al valor de la API. */
type Resultado = { guardado: true } | { guardado: false; error: string | null };

interface Props {
  abierto: boolean;
  carrito: CarritoCliente | null;
  /** Se está leyendo el carrito. */
  cargando: boolean;
  /** El carrito no se pudo leer: se ofrece intentar de nuevo. */
  errorCarga: string | null;
  /** La conversación en curso, para atarla a la cotización (se lee al enviar). */
  leerConversacion: () => string | null;
  alCerrar: () => void;
  alCambiar: (carrito: CarritoCliente) => void;
  alRecargar: () => void;
  /** La sesión venció: se vuelve al inicio. */
  alSinSesion: () => void;
}

const esSinSesion = (e: unknown) =>
  esError(e, 'sin_sesion') || (e instanceof ErrorApi && e.estado === 401);

/**
 * El carrito y la cotización (tarea 6.3, ADR-023) en un `dialog` modal nativo, como la
 * comparación: atrapa el foco, cierra con Escape y devuelve el foco al botón que lo abrió. Los
 * precios y los totales son los que devuelve la API con la lista de la sesión; la web solo
 * multiplica el precio de cada línea por su cantidad para mostrarla.
 *
 * Con `showModal()` todo lo de afuera queda inerte, también la región viva del asesor: por eso
 * el diálogo tiene la suya (WCAG 4.1.3).
 *
 * Con `memo`: escribir en el campo del asesor no lo vuelve a pintar (INP, tarea 6.5).
 */
export const Carrito = memo(PanelCarrito);

function PanelCarrito({
  abierto,
  carrito,
  cargando,
  errorCarga,
  leerConversacion,
  alCerrar,
  alCambiar,
  alRecargar,
  alSinSesion,
}: Props) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const resultado = useRef<HTMLDivElement>(null);
  const campoCorreo = useRef<HTMLInputElement>(null);
  const vacio = useRef<HTMLParagraphElement>(null);
  // Los botones «Quitar» de cada línea, para mover el foco al quitar una o al pedir el envío.
  const botonesQuitar = useRef<Map<string, HTMLButtonElement>>(new Map());
  // La posición de la línea quitada, para enfocar la que queda en su lugar.
  const quitada = useRef<number | null>(null);
  const id = useId();
  const [cambiando, setCambiando] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [correo, setCorreo] = useState('');
  const [errorCorreo, setErrorCorreo] = useState<string | null>(null);
  // Cuenta los errores del correo: con cada uno el foco vuelve al campo, aunque el texto se repita.
  const [fallasCorreo, setFallasCorreo] = useState(0);
  const [enviando, setEnviando] = useState(false);
  const [creada, setCreada] = useState<CotizacionCreada | null>(null);
  const [descargando, setDescargando] = useState(false);
  const [errorPdf, setErrorPdf] = useState<string | null>(null);
  // El carrito cambió después de crear la cotización: el resultado sigue, con una nota.
  const [desactualizada, setDesactualizada] = useState(false);

  // Se vacía la región antes de cada anuncio: así un texto igual al anterior también se lee.
  const [anuncio, setAnuncioCrudo] = useState('');
  const relojAnuncio = useRef<number | undefined>(undefined);
  const anunciar = useCallback((texto: string) => {
    window.clearTimeout(relojAnuncio.current);
    setAnuncioCrudo('');
    relojAnuncio.current = window.setTimeout(() => setAnuncioCrudo(texto), 50);
  }, []);
  useEffect(() => () => window.clearTimeout(relojAnuncio.current), []);

  useEffect(() => {
    const d = dialogo.current;
    if (!d) return;
    if (abierto && !d.open) d.showModal();
    if (!abierto && d.open) d.close();
  }, [abierto]);

  // Al cerrar se olvidan los errores. La última cotización se queda mientras dure la página:
  // al abrir otra vez se puede descargar sin enviar otra (y sin gastar cupo).
  const cerrar = () => {
    setError(null);
    setErrorCorreo(null);
    setErrorPdf(null);
    setAnuncioCrudo('');
    alCerrar();
  };

  useEffect(() => {
    if (creada) resultado.current?.focus();
  }, [creada]);

  useEffect(() => {
    if (fallasCorreo > 0) campoCorreo.current?.focus();
  }, [fallasCorreo]);

  const lineas = carrito?.lineas;
  useEffect(() => {
    const posicion = quitada.current;
    if (posicion === null || !lineas) return;
    quitada.current = null;
    const siguiente = lineas[Math.min(posicion, lineas.length - 1)];
    const boton = siguiente ? botonesQuitar.current.get(siguiente.id) : undefined;
    if (boton) boton.focus();
    else vacio.current?.focus();
  }, [lineas]);

  async function cambiar(linea: LineaCarritoCliente, cantidad: number): Promise<Resultado> {
    if (cambiando) return { guardado: false, error: null };
    setCambiando(linea.id);
    setError(null);
    const posicion = carrito?.lineas.findIndex((l) => l.id === linea.id) ?? -1;
    try {
      const nuevo = await fijarLinea(linea, cantidad);
      if (creada) setDesactualizada(true);
      if (cantidad === 0) quitada.current = Math.max(posicion, 0);
      alCambiar(nuevo);
      anunciar(
        cantidad === 0
          ? `Se quitó ${linea.nombre} de la cotización.`
          : `${linea.nombre}: ${cantidad} ${cantidad === 1 ? 'unidad' : 'unidades'}.`,
      );
      return { guardado: true };
    } catch (e) {
      if (esSinSesion(e)) {
        alSinSesion();
        return { guardado: false, error: null };
      }
      const mensaje = mensajeDe(e);
      anunciar(`${linea.nombre}: ${mensaje}`);
      return { guardado: false, error: mensaje };
    } finally {
      setCambiando(null);
    }
  }

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enviando || !carrito) return;
    if (!carrito.cotizable) {
      // El botón no está deshabilitado (no pierde el foco): se lleva al «Quitar» que falta.
      const primera = carrito.lineas.find(bloquea);
      if (primera) {
        // El motivo lo lee el lector con el botón (aria-describedby a la nota de la línea).
        botonesQuitar.current.get(primera.id)?.focus();
      }
      return;
    }
    const escribe = carrito.destino.tipo === 'escribir';
    if (escribe && !correo.trim()) {
      setErrorCorreo('Escriba el correo al que enviamos la cotización.');
      setFallasCorreo((n) => n + 1);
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
      setErrorPdf(null);
      setDesactualizada(false);
      anunciar(
        nueva.correoEnCamino
          ? `Cotización número ${numeroVisible(nueva.numero)} enviada.`
          : `Cotización número ${numeroVisible(nueva.numero)} guardada; el correo no salió.`,
      );
    } catch (e) {
      if (esSinSesion(e)) return alSinSesion();
      if (e instanceof ErrorApi && e.detalles.some((d) => d.campo === 'correo')) {
        setErrorCorreo(e.message);
        setFallasCorreo((n) => n + 1);
      } else setError(mensajeDe(e));
      // Puede que el carrito haya cambiado (otra pestaña o el asesor): se vuelve a leer.
      if (esError(e, 'carrito_no_cotizable')) alRecargar();
    } finally {
      setEnviando(false);
    }
  }

  /** El PDF se pide con `fetch`: un error de la API se muestra aquí, no como archivo. */
  async function descargar(c: CotizacionCreada) {
    if (descargando) return;
    setDescargando(true);
    setErrorPdf(null);
    try {
      await descargarPdf(c.id, c.numero);
    } catch (e) {
      if (esSinSesion(e)) return alSinSesion();
      setErrorPdf(mensajeDe(e));
    } finally {
      setDescargando(false);
    }
  }

  const todas = lineas ?? [];
  const marcadas = todas.some(sujetaAConfirmar);
  const bloqueantes = todas.filter(bloquea);

  return (
    <dialog
      ref={dialogo}
      aria-labelledby={`${id}-titulo`}
      onClose={cerrar}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-2xl flex-col rounded-lg bg-white p-0 text-neutral-900 shadow-xl backdrop:bg-neutral-900/50 open:flex"
    >
      <div className="flex items-center justify-between gap-4 border-b border-neutral-200 px-4 py-3">
        <h2 id={`${id}-titulo`} className="text-lg font-semibold">
          Su cotización
        </h2>
        <Boton variante="secundario" onClick={() => dialogo.current?.close()}>
          Cerrar
        </Boton>
      </div>

      {/* Anuncios para lector de pantalla mientras el diálogo está abierto. */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {anuncio}
      </div>

      {/* Fuera de la zona con aria-busy y con su línea reservada: se anuncia y no mueve la lista. */}
      <div role="status" className="min-h-5 px-4 pt-2 text-sm text-neutral-700">
        {cargando ? (carrito ? 'Actualizando…' : 'Cargando…') : null}
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pt-2 pb-4">
        <RegionMensaje mensaje={errorCarga} />
        {errorCarga ? (
          <div>
            <Boton variante="secundario" onClick={alRecargar} ocupado={cargando}>
              Intentar de nuevo
            </Boton>
          </div>
        ) : null}

        {carrito && todas.length === 0 ? (
          <p ref={vacio} tabIndex={-1} className={`rounded-sm text-neutral-800 ${FOCO}`}>
            Aún no hay productos. Use «Agregar a la cotización» en un producto recomendado o
            pídaselo al asesor.
          </p>
        ) : null}

        {todas.length > 0 ? (
          <ul role="list" aria-label="Productos de la cotización" className="flex flex-col gap-3">
            {todas.map((l) => (
              <li key={l.id}>
                <Linea
                  linea={l}
                  ocupada={cambiando === l.id}
                  bloqueada={cambiando !== null || enviando}
                  alCambiar={(cantidad) => cambiar(l, cantidad)}
                  anunciar={anunciar}
                  refQuitar={(boton) => {
                    if (boton) botonesQuitar.current.set(l.id, boton);
                    else botonesQuitar.current.delete(l.id);
                  }}
                />
              </li>
            ))}
          </ul>
        ) : null}

        {carrito && todas.length > 0 ? (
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
            {/* Las agotadas con precio sí suman: el aviso es solo para las que no tienen. */}
            {todas.some((l) => l.precioSinIva === null) ? (
              <p className="text-right text-sm text-neutral-700">
                El subtotal no incluye las líneas sin precio.
              </p>
            ) : null}
            {marcadas ? <p className="text-sm text-neutral-800">{NOTA_CONFIRMACION}</p> : null}
          </>
        ) : null}

        {creada ? (
          <div
            ref={resultado}
            tabIndex={-1}
            role="group"
            aria-labelledby={`${id}-resultado`}
            className={`rounded-md ${FOCO}`}
          >
            <Aviso
              tono={creada.correoEnCamino ? 'exito' : 'advertencia'}
              titulo={`Cotización N.º ${numeroVisible(creada.numero)}`}
              idTitulo={`${id}-resultado`}
            >
              <p>
                {creada.correoEnCamino
                  ? `La enviamos a ${creada.correo}. Puede tardar unos minutos en llegar.`
                  : creada.sinCorreo === 'tope'
                    ? 'Quedó guardada, pero hoy no podemos enviar más cotizaciones por correo. Descárguela aquí o escríbanos.'
                    : 'Quedó guardada, pero no pudimos enviar el correo. Descárguela aquí o escríbanos.'}
              </p>
              {desactualizada ? (
                <p className="mt-2 font-medium">
                  Esta cotización no incluye los cambios que hizo después de enviarla.
                </p>
              ) : null}
              <p className="mt-2">
                <Boton
                  variante="enlace"
                  ocupado={descargando}
                  onClick={() => void descargar(creada)}
                >
                  {descargando ? 'Descargando…' : 'Descargar el PDF'}
                  <span className="sr-only"> de la cotización {numeroVisible(creada.numero)}</span>
                </Boton>
              </p>
              <RegionMensaje mensaje={errorPdf} />
              {creada.correoEnCamino ? null : <Contacto className="mt-2" />}
            </Aviso>
          </div>
        ) : null}

        {carrito && todas.length > 0 ? (
          <form onSubmit={(e) => void enviar(e)} noValidate className="flex flex-col gap-3">
            {carrito.destino.tipo === 'registrado' ? (
              <p className="text-sm text-neutral-800">
                La enviamos a su correo registrado:{' '}
                <span className="font-medium break-all">{carrito.destino.correo}</span>
              </p>
            ) : (
              <Campo
                ref={campoCorreo}
                etiqueta="Correo para recibir la cotización"
                type="email"
                inputMode="email"
                autoComplete="email"
                maxLength={254}
                aria-required
                value={correo}
                readOnly={enviando}
                error={errorCorreo}
                // Aviso provisional: la política de tratamiento de datos la redacta Interoffice
                // (context/12 B57).
                ayuda="Le enviamos el PDF a este correo y lo guardamos con la cotización."
                onChange={(e) => setCorreo(e.target.value)}
              />
            )}
            {/* El error del envío, junto al botón: en un celular, arriba no se vería. */}
            <RegionMensaje mensaje={error} />
            {!carrito.cotizable ? (
              <p id={`${id}-bloqueo`} className="text-sm font-medium text-red-800">
                {bloqueantes.length > 0
                  ? `Para enviar la cotización, quite ${lista.format(bloqueantes.map((l) => l.nombre))}.`
                  : 'Por ahora no se puede enviar esta cotización.'}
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
                {creada ? 'Enviar una cotización nueva' : 'Enviar cotización'}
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
  anunciar,
  refQuitar,
}: {
  linea: LineaCarritoCliente;
  /** Se está guardando un cambio de esta línea. */
  ocupada: boolean;
  /** Se guarda otro cambio o se envía: no se acepta otro a la vez. */
  bloqueada: boolean;
  alCambiar: (cantidad: number) => Promise<Resultado>;
  anunciar: (texto: string) => void;
  refQuitar: (boton: HTMLButtonElement | null) => void;
}) {
  const id = useId();
  const [borrador, setBorrador] = useState(String(linea.cantidad));
  const [errorLinea, setErrorLinea] = useState<string | null>(null);
  // Si la cantidad cambia desde la API (el asesor u otra pestaña), el campo la sigue.
  const [vista, setVista] = useState(linea.cantidad);
  if (vista !== linea.cantidad) {
    setVista(linea.cantidad);
    setBorrador(String(linea.cantidad));
    setErrorLinea(null);
  }
  const nota = textoLinea(linea);
  const bloquear = bloquea(linea);
  const confirmarCantidad = sujetaAConfirmar(linea);

  const pedir = async (cantidad: number) => {
    setErrorLinea(null);
    const r = await alCambiar(cantidad);
    if (!r.guardado) {
      // No se guardó: el campo vuelve a lo que tiene la API, que es lo que sumaron los totales.
      setBorrador(String(linea.cantidad));
      setErrorLinea(r.error);
    }
  };

  const confirmar = () => {
    const valor = Number.parseInt(borrador, 10);
    if (!Number.isFinite(valor) || valor < 1) {
      setBorrador(String(linea.cantidad));
      setErrorLinea(CANTIDAD_INVALIDA);
      anunciar(CANTIDAD_INVALIDA);
      return;
    }
    const cantidad = Math.min(valor, MAX_UNIDADES_LINEA);
    if (cantidad !== linea.cantidad) void pedir(cantidad);
    else {
      setBorrador(String(cantidad));
      setErrorLinea(null);
    }
  };

  const sinAccion = bloqueada || undefined;
  return (
    <article
      aria-labelledby={`${id}-nombre`}
      className={`flex flex-col gap-2 rounded-md border p-3 ${bloquear ? 'border-red-700' : confirmarCantidad ? 'border-amber-700' : 'border-neutral-300'}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 id={`${id}-nombre`} className="font-semibold break-words">
          {linea.nombre}
          {confirmarCantidad ? (
            <span aria-hidden="true" className="ml-1">
              *
            </span>
          ) : null}
        </h3>
        <p className="font-semibold tabular-nums">
          {linea.precioSinIva === null ? (
            <span className="text-sm font-medium text-neutral-800">Precio a consultar</span>
          ) : (
            <>
              <span className="sr-only">Valor de la línea: </span>
              {pesos(linea.precioSinIva * linea.cantidad)}
              <span aria-hidden="true" className="ml-1 text-sm font-medium text-neutral-700">
                + IVA {TASA_IVA} %
              </span>
              <span className="sr-only"> más IVA del {TASA_IVA} %</span>
            </>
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
            <span aria-hidden="true" className="whitespace-nowrap">
              {pesos(linea.precioSinIva)} + IVA c/u
            </span>
            <span className="sr-only">{pesos(linea.precioSinIva)} más IVA cada uno</span>
          </>
        )}
      </p>
      {nota ? (
        <p
          id={`${id}-nota`}
          className={`text-sm font-medium ${bloquear ? 'text-red-800' : 'text-amber-950'}`}
        >
          <span className="sr-only">Nota: </span>
          {nota}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Boton
          variante="secundario"
          icono
          aria-disabled={sinAccion ?? (linea.cantidad <= 1 || undefined)}
          aria-label={`Restar una unidad de ${linea.nombre}`}
          aria-describedby={linea.cantidad <= 1 ? `${id}-minimo` : undefined}
          onClick={() => {
            if (bloqueada) return;
            if (linea.cantidad > 1) void pedir(linea.cantidad - 1);
            else anunciar(MINIMO_UNA);
          }}
        >
          <span aria-hidden="true">−</span>
        </Boton>
        {linea.cantidad <= 1 ? (
          <span id={`${id}-minimo`} hidden>
            {MINIMO_UNA}
          </span>
        ) : null}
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
          aria-invalid={errorLinea ? true : undefined}
          aria-describedby={errorLinea ? `${id}-error` : undefined}
          onChange={(e) => setBorrador(e.target.value.replace(/\D/g, ''))}
          onBlur={confirmar}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              confirmar();
            }
          }}
          className={`min-h-11 w-20 rounded-md border bg-white px-2 text-center text-base tabular-nums read-only:bg-neutral-100 ${errorLinea ? 'border-red-700' : 'border-neutral-500'} ${FOCO}`}
        />
        <Boton
          variante="secundario"
          icono
          aria-disabled={sinAccion ?? (linea.cantidad >= MAX_UNIDADES_LINEA || undefined)}
          aria-label={`Agregar una unidad de ${linea.nombre}`}
          onClick={() => {
            if (!bloqueada && linea.cantidad < MAX_UNIDADES_LINEA) void pedir(linea.cantidad + 1);
          }}
        >
          <span aria-hidden="true">+</span>
        </Boton>
        <Boton
          ref={refQuitar}
          variante="enlace"
          aria-disabled={sinAccion}
          aria-describedby={nota ? `${id}-nota` : undefined}
          onClick={() => {
            if (!bloqueada) void pedir(0);
          }}
        >
          Quitar<span className="sr-only"> {linea.nombre}</span>
        </Boton>
        {ocupada ? <span className="text-sm text-neutral-700">Guardando…</span> : null}
      </div>
      {errorLinea ? (
        <p id={`${id}-error`} className="text-sm font-medium text-red-800">
          {errorLinea}
        </p>
      ) : null}
    </article>
  );
}
