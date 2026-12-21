'use client';

import {
  type CarritoCliente,
  type CotizacionCreada,
  type LineaCarritoCliente,
  numeroVisible,
  TASA_IVA,
} from '@interoffice/shared';
import { type FormEvent, memo, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Contacto } from '../../componentes/contacto';
import { Aviso, Boton, FOCO, RegionMensaje } from '../../componentes/ui';
import { useAjustes } from '../../lib/ajustes';
import { mostrarEnSuCaja } from '../../lib/desplazar';
import { ErrorApi, esError, mensajeDe } from '../../lib/api';
import { bloquea, descargarPdf, fijarLinea, pedirCotizacion, textoLinea } from '../../lib/carrito';
import { avisarContacto } from '../../lib/datos-tablero';
import { pesos } from '../../lib/formato';
import { TarjetaContacto } from './contacto-comercial';
import { Foto } from './tarjeta-producto';

const MINIMO_UNA = 'Lleva una unidad. Para quitarlo use «Quitar».';

/** El máximo por línea es el de Configuración (ADR-042). */
const cantidadInvalida = (maximo: number) =>
  `Escriba una cantidad de 1 a ${maximo.toLocaleString('es-CO')}. Para quitarlo use «Quitar».`;

/** Solo la línea que pasa del stock lleva el asterisco y la nota del PDF; las que bloquean, no. */
const sujetaAConfirmar = (l: LineaCarritoCliente) => l.motivo === 'SOBRE_STOCK' && !bloquea(l);

const lista = new Intl.ListFormat('es', { type: 'conjunction' });

/** Resultado de un cambio de cantidad: si no se guardó, la línea vuelve al valor de la API. */
type Resultado = { guardado: true } | { guardado: false; error: string | null };

interface Props {
  /**
   * En pantallas anchas el carrito va siempre a la vista, en la columna derecha (diseño aprobado,
   * AsesorChat); en las angostas es un diálogo a pantalla completa (CotizacionCel).
   */
  lateral: boolean;
  abierto: boolean;
  /** El nombre del cliente, para el mensaje de WhatsApp. */
  nombre: string | null;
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
  lateral,
  abierto,
  nombre,
  carrito,
  cargando,
  errorCarga,
  leerConversacion,
  alCerrar,
  alCambiar,
  alRecargar,
  alSinSesion,
}: Props) {
  const textos = useAjustes().cotizacion;
  const dialogo = useRef<HTMLDialogElement>(null);
  const resultado = useRef<HTMLDivElement>(null);
  const vacio = useRef<HTMLParagraphElement>(null);
  // Los botones «Quitar» de cada línea, para mover el foco al quitar una o al pedir el envío.
  const botonesQuitar = useRef<Map<string, HTMLButtonElement>>(new Map());
  // La posición de la línea quitada, para enfocar la que queda en su lugar.
  const quitada = useRef<number | null>(null);
  const id = useId();
  const [cambiando, setCambiando] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [creada, setCreada] = useState<CotizacionCreada | null>(null);
  const [descargando, setDescargando] = useState(false);
  const [errorPdf, setErrorPdf] = useState<string | null>(null);
  // El carrito cambió después de crear la cotización: el resultado sigue, con una nota.
  const [desactualizada, setDesactualizada] = useState(false);
  // «Hablar con un asesor» abre los datos de comercial debajo del botón (diseño AsesorChat), en
  // el panel y en el diálogo. «Contacto» del menú lleva a su propia vista (ADR-037).
  const [verContacto, setVerContacto] = useState(false);
  const idTarjetaContacto = `${id}-contacto`;

  // Se vacía la región antes de cada anuncio: así un texto igual al anterior también se lee.
  const [anuncio, setAnuncioCrudo] = useState('');
  const relojAnuncio = useRef<number | undefined>(undefined);
  const anunciar = useCallback((texto: string) => {
    window.clearTimeout(relojAnuncio.current);
    setAnuncioCrudo('');
    relojAnuncio.current = window.setTimeout(() => setAnuncioCrudo(texto), 50);
  }, []);
  useEffect(() => () => window.clearTimeout(relojAnuncio.current), []);

  // Al girar la tableta el diálogo se vuelve el panel lateral (o al revés) sin pasar por
  // «cerrar»: los errores del modo anterior no se quedan.
  const [lateralAntes, setLateralAntes] = useState(lateral);
  if (lateral !== lateralAntes) {
    setLateralAntes(lateral);
    setError(null);
    setErrorPdf(null);
  }

  useEffect(() => {
    const d = dialogo.current;
    if (!d) return;
    if (abierto && !d.open) d.showModal();
    if (!abierto && d.open) d.close();
  }, [abierto, lateral]);

  // Al cerrar se olvidan los errores. La última cotización se queda mientras dure la página:
  // al abrir otra vez se puede descargar sin enviar otra (y sin gastar cupo).
  const cerrar = () => {
    setError(null);
    setErrorPdf(null);
    setAnuncioCrudo('');
    alCerrar();
  };

  useEffect(() => {
    if (creada) resultado.current?.focus();
  }, [creada]);

  const lineas = carrito?.lineas;
  const cuenta = lineas?.length ?? 0;
  // En el escritorio el panel empieza plegado y se abre solo cuando se agrega un producto
  // (B93). La primera lectura del carrito no lo abre: solo un producto nuevo después.
  const [desplegado, setDesplegado] = useState(false);
  const [cuentaAntes, setCuentaAntes] = useState<number | null>(null);
  if (carrito && cuenta !== cuentaAntes) {
    setCuentaAntes(cuenta);
    if (cuentaAntes !== null && cuenta > cuentaAntes) setDesplegado(true);
  }
  // Un error al leer el carrito también lo abre: plegado no se vería ni se podría reintentar.
  const [errorAntes, setErrorAntes] = useState(errorCarga);
  if (errorCarga !== errorAntes) {
    setErrorAntes(errorCarga);
    if (errorCarga) setDesplegado(true);
  }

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
    setEnviando(true);
    setError(null);
    try {
      // Va al correo que el cliente tiene registrado: aquí no se escribe ninguno (ADR-023).
      const nueva = await pedirCotizacion({ conversacionId: leerConversacion() });
      setCreada(nueva);
      setErrorPdf(null);
      setDesactualizada(false);
      // Trae el número de esta cotización, que va en el mensaje de WhatsApp (ADR-050).
      alRecargar();
      anunciar(
        nueva.correoEnCamino
          ? `Cotización número ${numeroVisible(nueva.numero)} enviada.`
          : `Cotización número ${numeroVisible(nueva.numero)} guardada; el correo no salió.`,
      );
    } catch (e) {
      if (esSinSesion(e)) return alSinSesion();
      setError(mensajeDe(e));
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

  // La tarjeta de contacto abre debajo del botón, casi siempre fuera de la vista.
  const alPieContacto = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Solo se mueve «Mi cotización»: el chat queda donde el cliente lo dejó.
    if (verContacto) mostrarEnSuCaja(alPieContacto.current, 'arriba');
  }, [verContacto]);

  const todas = lineas ?? [];
  const marcadas = todas.some(sujetaAConfirmar);
  const bloqueantes = todas.filter(bloquea);

  const contacto = (
    <div ref={alPieContacto} className="flex flex-col gap-4">
      <Boton
        variante="suave"
        ancho
        aria-expanded={verContacto}
        aria-controls={verContacto ? idTarjetaContacto : undefined}
        onClick={() => {
          // Al abrirla: la señal de interés para el tablero (ADR-043). Cerrarla no cuenta.
          if (!verContacto) avisarContacto();
          setVerContacto((v) => !v);
        }}
      >
        Hablar con un asesor
      </Boton>
      {verContacto ? (
        <TarjetaContacto
          id={idTarjetaContacto}
          cliente={{ nombre, cotizacion: carrito?.ultimaCotizacion ?? null }}
          alSinSesion={alSinSesion}
        />
      ) : null}
    </div>
  );

  /** Anuncios para lector de pantalla (los cambios del asesor, aunque el panel esté plegado). */
  const regionAnuncio = (
    <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
      {anuncio}
    </div>
  );

  const cuerpo = (
    <>
      {/* En el diálogo, dentro: con él abierto, lo de afuera queda inerte. */}
      {lateral ? null : regionAnuncio}

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pb-5 lg:px-[26px]">
        {/* Fuera de la zona con aria-busy y con su línea reservada: se anuncia y no mueve la lista. */}
        {/* En el panel lateral siempre visible no se anuncia: recarga tras cada respuesta de
            Offi y taparía su anuncio. */}
        <div role={lateral ? undefined : 'status'} className="-mb-2 min-h-5 text-sm text-suave">
          {cargando ? (carrito ? 'Actualizando…' : 'Cargando…') : null}
        </div>
        <RegionMensaje mensaje={errorCarga} />
        {errorCarga ? (
          <div>
            <Boton variante="secundario" onClick={alRecargar} ocupado={cargando}>
              Intentar de nuevo
            </Boton>
          </div>
        ) : null}

        {carrito && todas.length === 0 ? (
          <p ref={vacio} tabIndex={-1} className={`rounded-sm text-suave ${FOCO}`}>
            Aún no hay productos. Use «Agregar a la cotización» en un producto recomendado o
            pídaselo a Offi.
          </p>
        ) : null}

        {todas.length > 0 ? (
          <ul role="list" aria-label="Productos de la cotización" className="flex flex-col">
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

        {/* Los totales y el envío van al pie del panel (margin-top: auto), como en el diseño. */}
        <div className="mt-auto flex flex-col gap-4">
          {carrito && todas.length > 0 ? (
            <div className="flex flex-col gap-2 max-lg:rounded-tarjeta max-lg:border max-lg:border-filete max-lg:bg-white max-lg:p-4">
              <dl className="grid grid-cols-[1fr_auto] gap-y-1.5 tabular-nums [&_dd]:pl-4">
                <dt className="text-suave">Subtotal</dt>
                <dd className="text-right">{pesos(carrito.totales.subtotal)}</dd>
                <dt className="text-suave">IVA {TASA_IVA} %</dt>
                <dd className="text-right">{pesos(carrito.totales.iva)}</dd>
                <dt className="mt-1.5 border-t-2 border-indigo pt-2 font-semibold text-indigo">
                  Total
                </dt>
                <dd className="mt-1.5 border-t-2 border-indigo pt-2 text-right font-titulo text-[1.375rem] leading-tight font-bold text-indigo">
                  {pesos(carrito.totales.total)}
                </dd>
              </dl>
              {/* Las agotadas con precio sí suman: el aviso es solo para las que no tienen. */}
              {todas.some((l) => l.precioSinIva === null) ? (
                <p className="text-right text-sm text-suave">
                  El subtotal no incluye las líneas sin precio.
                </p>
              ) : null}
              {marcadas ? <p className="text-sm text-tinta">{textos.notaConfirmacion}</p> : null}
            </div>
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
                  {creada.correoEnCamino && creada.correo
                    ? `La enviamos a ${creada.correo}. Puede tardar unos minutos en llegar.`
                    : creada.sinCorreo === 'tope'
                      ? 'Quedó guardada, pero hoy no podemos enviar más cotizaciones por correo. Descárguela aquí o escríbanos.'
                      : creada.sinCorreo === 'sin_destino'
                        ? 'Quedó guardada, pero no tenemos un correo registrado para enviarla. Descárguela aquí o escríbanos.'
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
                    <span className="sr-only">
                      {' '}
                      de la cotización {numeroVisible(creada.numero)}
                    </span>
                  </Boton>
                </p>
                <RegionMensaje mensaje={errorPdf} />
                {creada.correoEnCamino && creada.correo ? null : <Contacto className="mt-2" />}
              </Aviso>
            </div>
          ) : null}

          {carrito && todas.length > 0 ? (
            <form onSubmit={(e) => void enviar(e)} noValidate className="flex flex-col gap-3">
              <p className="text-sm text-tinta">
                {carrito.destino.tipo === 'registrado' ? (
                  <>
                    La enviamos a su correo registrado:{' '}
                    <span className="font-medium break-all">{carrito.destino.correo}</span>
                  </>
                ) : (
                  'Queda guardada y puede descargar el PDF.'
                )}
              </p>
              {/* El error del envío, junto al botón: en un celular, arriba no se vería. */}
              <RegionMensaje mensaje={error} />
              {!carrito.cotizable ? (
                <p id={`${id}-bloqueo`} className="text-sm font-medium text-error">
                  {bloqueantes.length > 0
                    ? `Para enviar la cotización, quite ${lista.format(bloqueantes.map((l) => l.nombre))}.`
                    : 'Por ahora no se puede enviar esta cotización.'}
                </p>
              ) : null}
              <Boton
                type="submit"
                ancho
                grande
                ocupado={enviando}
                textoOcupado="Enviando…"
                aria-disabled={!carrito.cotizable || undefined}
                aria-describedby={carrito.cotizable ? undefined : `${id}-bloqueo`}
              >
                {creada ? 'Enviar una cotización nueva' : 'Enviar cotización'}
              </Boton>
            </form>
          ) : null}
          {lateral ? null : contacto}
        </div>
      </div>
    </>
  );

  const ayuda = <p className="text-sm text-suave">Mi selección + IVA {TASA_IVA}&nbsp;%</p>;

  if (lateral) {
    const idRegion = `${id}-region`;
    return (
      <aside
        aria-labelledby={`${id}-titulo`}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto"
      >
        <div className="flex shrink-0 flex-col gap-1 px-[26px] pt-[26px] pb-3">
          {/* Desplegable (B93): el botón va dentro del h2, como un acordeón. */}
          <h2 id={`${id}-titulo`} className="text-[1.1875rem] font-bold text-indigo">
            <button
              type="button"
              aria-expanded={desplegado}
              aria-controls={idRegion}
              onClick={() => setDesplegado((d) => !d)}
              className={`-mx-2 flex min-h-11 w-[calc(100%+1rem)] items-center gap-2 rounded-md px-2 text-left hover:bg-lila ${FOCO}`}
            >
              <span>Mi cotización</span>{' '}
              {cuenta > 0 ? (
                <span className="rounded-full bg-indigo px-2 py-0.5 text-sm leading-none font-semibold text-white tabular-nums">
                  {cuenta}
                  <span className="sr-only">{cuenta === 1 ? ' producto' : ' productos'}</span>
                </span>
              ) : null}
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.25"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className={`ml-auto size-5 shrink-0 transition-transform motion-reduce:transition-none ${desplegado ? 'rotate-180' : ''}`}
              >
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>
          </h2>
          {ayuda}
          {!desplegado && carrito && cuenta > 0 ? (
            <p className="text-sm text-tinta tabular-nums">
              Total con IVA: <span className="font-semibold">{pesos(carrito.totales.total)}</span>
            </p>
          ) : null}
        </div>
        {regionAnuncio}
        {/* Plegado se oculta (hidden): fuera del orden del teclado y del lector. */}
        {/* Con el contacto abierto se desplaza el panel entero; si no, solo la lista. */}
        <div
          id={idRegion}
          hidden={!desplegado}
          className={`flex flex-col ${verContacto ? 'shrink-0' : 'min-h-0 flex-1'}`}
        >
          {cuerpo}
        </div>
        {/* Plegado o no, el contacto de comercial queda al pie del panel. */}
        <div className={`shrink-0 px-[26px] pb-5 ${desplegado ? '' : 'mt-auto'}`}>{contacto}</div>
      </aside>
    );
  }

  return (
    <dialog
      ref={dialogo}
      aria-labelledby={`${id}-titulo`}
      onClose={cerrar}
      className="m-0 h-dvh max-h-none w-full max-w-none flex-col bg-sol p-0 text-tinta backdrop:bg-tinta/55 open:flex"
    >
      <div className="flex items-center gap-3 bg-indigo px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 text-white">
        <button
          type="button"
          aria-label="Volver con Offi"
          onClick={() => dialogo.current?.close()}
          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-white/15 hover:bg-white/25 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.25"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="size-6"
          >
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>
        <h2 id={`${id}-titulo`} className="text-xl font-bold">
          Mi cotización
        </h2>
      </div>
      <div className="px-5 pt-4">{ayuda}</div>
      {cuerpo}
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
  const textos = useAjustes().cotizacion;
  const maximo = textos.maxUnidadesLinea;
  const CANTIDAD_INVALIDA = cantidadInvalida(maximo);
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
  const nota = textoLinea(linea, textos);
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
    const cantidad = Math.min(valor, maximo);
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
      className={`flex gap-3 border-b border-filete py-3.5 ${bloquear ? 'border-l-4 border-l-error pl-3' : confirmarCantidad ? 'border-l-4 border-l-aviso pl-3' : ''}`}
    >
      {/* La miniatura (B93): se ve qué producto es. Decorativa, el nombre va al lado. */}
      <div className="shrink-0 self-start rounded-md border border-filete bg-white">
        <Foto imagen={linea.imagen} tamano={56} decorativa />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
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
              <span className="text-sm font-medium text-tinta">Precio a consultar</span>
            ) : (
              <>
                <span className="sr-only">Valor de la línea: </span>
                {pesos(linea.precioSinIva * linea.cantidad)}
                <span aria-hidden="true" className="ml-1 text-sm font-medium text-suave">
                  + IVA {TASA_IVA} %
                </span>
                <span className="sr-only"> más IVA del {TASA_IVA} %</span>
              </>
            )}
          </p>
        </div>
        <p className="text-sm break-words text-suave">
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
            className={`text-sm font-medium ${bloquear ? 'text-error' : 'text-aviso-texto'}`}
          >
            <span className="sr-only">Nota: </span>
            {nota}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="flex items-center rounded-[8px] border border-filete bg-white">
            <Boton
              variante="suave"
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
              className={`min-h-11 w-14 border-x bg-white px-1 text-center text-base font-semibold tabular-nums read-only:bg-arena-clara ${errorLinea ? 'border-error' : 'border-filete'} ${FOCO}`}
            />
            <Boton
              variante="suave"
              icono
              aria-disabled={sinAccion ?? (linea.cantidad >= maximo || undefined)}
              aria-label={`Agregar una unidad de ${linea.nombre}`}
              onClick={() => {
                if (!bloqueada && linea.cantidad < maximo) void pedir(linea.cantidad + 1);
              }}
            >
              <span aria-hidden="true">+</span>
            </Boton>
          </div>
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
          {ocupada ? <span className="text-sm text-suave">Guardando…</span> : null}
        </div>
        {errorLinea ? (
          <p id={`${id}-error`} className="text-sm font-medium text-error">
            {errorLinea}
          </p>
        ) : null}
      </div>
    </article>
  );
}
