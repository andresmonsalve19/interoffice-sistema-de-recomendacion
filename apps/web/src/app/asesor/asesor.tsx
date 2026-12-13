'use client';

import { LARGO_MAXIMO_MENSAJE_CHAT, type TarjetaProducto as Datos } from '@interoffice/shared';
import { useRouter } from 'next/navigation';
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Contacto } from '../../componentes/contacto';
import { TextoAsesor } from '../../componentes/texto-asesor';
import { Aviso, Boton, FOCO, RegionMensaje } from '../../componentes/ui';
import { ErrorApi, esError, mensajeDe } from '../../lib/api';
import { enviarMensaje, pedirTarjetas } from '../../lib/chat';
import {
  actividad,
  idsRecomendados,
  RESPUESTA_VACIA,
  type Respuesta,
  textos,
} from '../../lib/flujo';
import { leerSesion, salir } from '../../lib/sesion';
import { Comparacion } from './comparacion';
import { MAX_COMPARAR, TarjetaProducto } from './tarjeta-producto';

type EstadoSesion =
  | { tipo: 'cargando' }
  | { tipo: 'error'; mensaje: string }
  | { tipo: 'listo'; nombre: string | null };

type EstadoTarjetas = 'sin' | 'cargando' | 'listas' | 'error';

type Mensaje =
  | { id: string; rol: 'cliente'; texto: string }
  | { id: string; rol: 'asesor'; respuesta: Respuesta; ids: string[]; tarjetas: EstadoTarjetas };

type MensajeAsesor = Extract<Mensaje, { rol: 'asesor' }>;

interface ErrorEnvio {
  mensaje: string;
  /** La conversación ya no sirve: se ofrece empezar otra. */
  nueva: boolean;
  /** El asesor no puede atender ahora: se muestran los teléfonos y el correo. */
  contacto: boolean;
}

/** Canal entre pestañas: al salir en una, las demás vuelven al inicio. */
const CANAL_SESION = 'interoffice-sesion';

/** A esta distancia del final, la página sigue la respuesta mientras llega. */
const MARGEN_SEGUIR_PX = 160;

/** Avisa desde cuántos caracteres se muestra el contador. */
const AVISO_LARGO = LARGO_MAXIMO_MENSAJE_CHAT - 200;

const EJEMPLOS = [
  'Busco una silla ergonómica para trabajar muchas horas',
  'Necesito sillas para una sala de espera',
  'Quiero comparar sillas de gerencia',
] as const;

const nuevoId = () => crypto.randomUUID();

/** Los errores que dejan la conversación sin uso. */
const CONVERSACION_TERMINADA = new Set(['conversacion_llena', 'no_encontrado']);

/** Los errores en los que conviene ofrecer hablar con una persona. */
const CON_CONTACTO = new Set(['asesor_no_disponible', 'cupo_diario']);

/**
 * El asesor del cliente (tarea 6.2, ADR-022): chat con la respuesta en vivo, tarjetas de lo
 * recomendado con el precio de su lista, comparación y «ver otra opción». La sesión y la lista
 * las revisa la API en cada llamada (docs/03 §16); sin sesión, se vuelve al inicio.
 */
export function Asesor() {
  const router = useRouter();
  const idComposer = useId();
  const titulo = useRef<HTMLHeadingElement>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  const final = useRef<HTMLDivElement>(null);
  const control = useRef<AbortController | null>(null);
  const conversacion = useRef<string | null>(null);
  const seguir = useRef(true);

  const [sesion, setSesion] = useState<EstadoSesion>({ tipo: 'cargando' });
  const [intento, setIntento] = useState(0);
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [borrador, setBorrador] = useState('');
  const [enCurso, setEnCurso] = useState(false);
  const [errorEnvio, setErrorEnvio] = useState<ErrorEnvio | null>(null);
  const [tarjetas, setTarjetas] = useState<Record<string, Datos>>({});
  // Las ya cargadas, para no pedirlas otra vez desde un envío que empezó antes.
  const cargadas = useRef<Record<string, Datos>>({});
  const [comparar, setComparar] = useState<string[]>([]);
  const [comparacionAbierta, setComparacionAbierta] = useState(false);
  const [anuncio, setAnuncio] = useState('');
  const [saliendo, setSaliendo] = useState(false);
  const [errorSalir, setErrorSalir] = useState<string | null>(null);

  const alInicio = useCallback(() => {
    control.current?.abort();
    router.replace('/');
  }, [router]);

  useEffect(() => {
    const c = new AbortController();
    leerSesion(c.signal)
      .then((s) => {
        if (s.estado === 'ACCESO') setSesion({ tipo: 'listo', nombre: s.nombre });
        else alInicio();
      })
      .catch((e: unknown) => {
        if (!c.signal.aborted) setSesion({ tipo: 'error', mensaje: mensajeDe(e) });
      });
    return () => c.abort();
  }, [alInicio, intento]);

  useEffect(() => {
    if (sesion.tipo === 'listo') titulo.current?.focus();
  }, [sesion.tipo]);

  // Otra pestaña salió, o se volvió con «atrás» a una página guardada: se revisa la sesión.
  useEffect(() => {
    const canal =
      typeof BroadcastChannel === 'function' ? new BroadcastChannel(CANAL_SESION) : null;
    if (canal) canal.onmessage = () => alInicio();
    const alMostrar = (evento: PageTransitionEvent) => {
      if (!evento.persisted) return;
      leerSesion()
        .then((s) => {
          if (s.estado !== 'ACCESO') alInicio();
        })
        .catch(() => undefined);
    };
    window.addEventListener('pageshow', alMostrar);
    return () => {
      canal?.close();
      window.removeEventListener('pageshow', alMostrar);
    };
  }, [alInicio]);

  useEffect(() => () => control.current?.abort(), []);

  // La página sigue la respuesta solo si el cliente está al final (no le quita lo que lee).
  useEffect(() => {
    const alDesplazar = () => {
      const { scrollY, innerHeight } = window;
      seguir.current =
        scrollY + innerHeight >= document.documentElement.scrollHeight - MARGEN_SEGUIR_PX;
    };
    window.addEventListener('scroll', alDesplazar, { passive: true });
    return () => window.removeEventListener('scroll', alDesplazar);
  }, []);

  useEffect(() => {
    if (seguir.current) final.current?.scrollIntoView({ block: 'end' });
  }, [mensajes]);

  const cambiarAsesor = (id: string, cambio: (m: MensajeAsesor) => MensajeAsesor) =>
    setMensajes((lista) => lista.map((m) => (m.id === id && m.rol === 'asesor' ? cambio(m) : m)));

  async function cargarTarjetas(idMensaje: string, ids: string[]) {
    const faltan = ids.filter((id) => !cargadas.current[id]);
    if (faltan.length === 0) {
      cambiarAsesor(idMensaje, (m) => ({ ...m, tarjetas: 'listas' }));
      return;
    }
    cambiarAsesor(idMensaje, (m) => ({ ...m, tarjetas: 'cargando' }));
    try {
      const nuevas = await pedirTarjetas(faltan);
      const todas = { ...cargadas.current };
      for (const t of nuevas) todas[t.id] = t;
      cargadas.current = todas;
      setTarjetas(todas);
      cambiarAsesor(idMensaje, (m) => ({ ...m, tarjetas: 'listas' }));
      if (nuevas.length > 0) {
        setAnuncio(
          nuevas.length === 1
            ? 'Se muestra 1 producto con el precio de su lista.'
            : `Se muestran ${nuevas.length} productos con el precio de su lista.`,
        );
      }
    } catch (e) {
      if (esSinSesion(e)) return alInicio();
      cambiarAsesor(idMensaje, (m) => ({ ...m, tarjetas: 'error' }));
    }
  }

  async function enviar(texto: string) {
    const mensaje = texto.trim();
    if (!mensaje || enCurso || mensaje.length > LARGO_MAXIMO_MENSAJE_CHAT) return;
    const idCliente = nuevoId();
    const idAsesor = nuevoId();
    const c = new AbortController();
    control.current = c;
    seguir.current = true;
    setErrorEnvio(null);
    setBorrador('');
    setEnCurso(true);
    setAnuncio('El asesor está respondiendo.');
    setMensajes((lista) => [
      ...lista,
      { id: idCliente, rol: 'cliente', texto: mensaje },
      { id: idAsesor, rol: 'asesor', respuesta: RESPUESTA_VACIA, ids: [], tarjetas: 'sin' },
    ]);
    try {
      const respuesta = await enviarMensaje({
        conversacionId: conversacion.current,
        mensaje,
        senal: c.signal,
        alCambiar: (r) => cambiarAsesor(idAsesor, (m) => ({ ...m, respuesta: r })),
      });
      if (respuesta.conversacionId) conversacion.current = respuesta.conversacionId;
      const ids = idsRecomendados(respuesta.partes);
      cambiarAsesor(idAsesor, (m) => ({ ...m, respuesta, ids }));
      const dicho = textos(respuesta.partes)
        .map((p) => p.texto)
        .join('\n');
      setAnuncio(
        respuesta.fin === 'detenida'
          ? 'Respuesta detenida.'
          : respuesta.fin === 'error'
            ? (respuesta.error ?? 'El asesor no pudo terminar la respuesta.')
            : `El asesor respondió: ${dicho}`,
      );
      if (ids.length > 0 && respuesta.fin !== 'error') void cargarTarjetas(idAsesor, ids);
    } catch (e) {
      if (esSinSesion(e)) return alInicio();
      // No llegó a empezar: se quita el mensaje y el texto vuelve al campo.
      setMensajes((lista) => lista.filter((m) => m.id !== idCliente && m.id !== idAsesor));
      setBorrador(mensaje);
      setAnuncio('');
      setErrorEnvio({
        mensaje: mensajeDe(e),
        nueva: e instanceof ErrorApi && CONVERSACION_TERMINADA.has(e.codigo),
        contacto: e instanceof ErrorApi && CON_CONTACTO.has(e.codigo),
      });
    } finally {
      if (control.current === c) control.current = null;
      setEnCurso(false);
    }
  }

  function nuevaConversacion() {
    control.current?.abort();
    conversacion.current = null;
    setMensajes([]);
    setComparar([]);
    setErrorEnvio(null);
    setBorrador('');
    setAnuncio('Nueva conversación.');
    campo.current?.focus();
  }

  async function cerrar() {
    if (saliendo) return;
    setSaliendo(true);
    setErrorSalir(null);
    control.current?.abort();
    if (await salir()) {
      if (typeof BroadcastChannel === 'function') {
        const canal = new BroadcastChannel(CANAL_SESION);
        canal.postMessage('salir');
        canal.close();
      }
      setMensajes([]);
      cargadas.current = {};
      setTarjetas({});
      router.replace('/');
      return;
    }
    setSaliendo(false);
    setErrorSalir('No pudimos cerrar la sesión. Revise su conexión e intente de nuevo.');
  }

  function alEnviar(evento: FormEvent) {
    evento.preventDefault();
    void enviar(borrador);
  }

  function alComparar(id: string, elegido: boolean) {
    setComparar((lista) =>
      elegido
        ? lista.includes(id) || lista.length >= MAX_COMPARAR
          ? lista
          : [...lista, id]
        : lista.filter((x) => x !== id),
    );
  }

  const alOtraOpcion = enCurso
    ? null
    : (t: Datos) => void enviar(`Muéstreme otra opción parecida a ${t.nombre} (${t.referencia}).`);

  const enComparacion = comparar.flatMap((id) => tarjetas[id] ?? []);

  if (sesion.tipo !== 'listo') {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold">Su asesor</h1>
        <RegionMensaje mensaje={sesion.tipo === 'error' ? sesion.mensaje : null} />
        {sesion.tipo === 'cargando' ? <p className="text-neutral-700">Cargando…</p> : null}
        {sesion.tipo === 'error' ? (
          <div className="flex flex-col gap-3 sm:flex-row">
            <Boton
              onClick={() => {
                setSesion({ tipo: 'cargando' });
                setIntento((n) => n + 1);
              }}
            >
              Intentar de nuevo
            </Boton>
            <Boton variante="secundario" onClick={() => router.push('/')}>
              Volver al inicio
            </Boton>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1
            ref={titulo}
            tabIndex={-1}
            className={`rounded-sm text-2xl font-semibold text-balance ${FOCO}`}
          >
            {sesion.nombre ? `Hola, ${sesion.nombre}` : 'Su asesor'}
          </h1>
          <p className="text-neutral-700">
            Cuéntenos qué necesita y le recomendamos productos con el precio de su lista.
          </p>
        </div>
        <div className="flex gap-2">
          {mensajes.length > 0 ? (
            <Boton variante="secundario" onClick={nuevaConversacion}>
              Nueva conversación
            </Boton>
          ) : null}
          <Boton
            variante="secundario"
            ocupado={saliendo}
            textoOcupado="Saliendo…"
            onClick={() => void cerrar()}
          >
            Salir
          </Boton>
        </div>
      </div>
      <RegionMensaje mensaje={errorSalir} />

      {/* Anuncios para lector de pantalla: el progreso y la respuesta completa, no cada letra. */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {anuncio}
      </div>

      <section aria-label="Conversación" className="flex flex-1 flex-col gap-4">
        {mensajes.length === 0 ? (
          <div className="flex flex-col gap-3 rounded-lg border border-dashed border-neutral-400 p-4">
            <p className="font-medium">Puede empezar con una de estas preguntas:</p>
            <ul className="flex flex-col gap-2">
              {EJEMPLOS.map((ejemplo) => (
                <li key={ejemplo}>
                  <Boton variante="secundario" ancho onClick={() => void enviar(ejemplo)}>
                    <span className="w-full text-left">{ejemplo}</span>
                  </Boton>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {mensajes.map((m) =>
          m.rol === 'cliente' ? (
            <div key={m.id} className="flex justify-end">
              <div className="max-w-[85%] rounded-lg bg-neutral-900 px-4 py-2 text-white">
                <h2 className="sr-only">Usted dijo</h2>
                <p className="break-words whitespace-pre-wrap">{m.texto}</p>
              </div>
            </div>
          ) : (
            <RespuestaAsesor
              key={m.id}
              mensaje={m}
              tarjetas={tarjetas}
              comparar={comparar}
              alComparar={alComparar}
              alOtraOpcion={alOtraOpcion}
              alReintentarTarjetas={() => void cargarTarjetas(m.id, m.ids)}
            />
          ),
        )}
        <div ref={final} />
      </section>

      <div className="sticky bottom-0 -mx-4 flex flex-col gap-2 border-t border-neutral-200 bg-neutral-50/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
        <RegionMensaje
          mensaje={errorEnvio ? errorEnvio.mensaje : null}
          className="has-[>div>*]:mb-1"
        />
        {errorEnvio?.contacto ? <Contacto className="text-sm" /> : null}
        {errorEnvio?.nueva ? (
          <div>
            <Boton variante="secundario" onClick={nuevaConversacion}>
              Empezar una conversación nueva
            </Boton>
          </div>
        ) : null}

        {comparar.length > 0 ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span>
              {comparar.length} de {MAX_COMPARAR} para comparar
            </span>
            <Boton
              variante="enlace"
              aria-disabled={comparar.length < 2 || undefined}
              onClick={() => {
                if (comparar.length >= 2) setComparacionAbierta(true);
              }}
            >
              Comparar
            </Boton>
            <Boton variante="enlace" onClick={() => setComparar([])}>
              Quitar todos
            </Boton>
            {comparar.length < 2 ? (
              <span className="text-neutral-700">Elija al menos 2.</span>
            ) : null}
          </div>
        ) : null}

        <form onSubmit={alEnviar} className="flex flex-col gap-1">
          <label htmlFor={idComposer} className="text-sm font-medium">
            Escriba su mensaje
          </label>
          <div className="flex items-end gap-2">
            <textarea
              ref={campo}
              id={idComposer}
              value={borrador}
              rows={2}
              maxLength={LARGO_MAXIMO_MENSAJE_CHAT}
              aria-describedby={`${idComposer}-ayuda`}
              onChange={(e) => setBorrador(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void enviar(borrador);
                }
              }}
              className={`min-h-11 flex-1 resize-y rounded-md border border-neutral-500 bg-white px-3 py-2 text-base ${FOCO}`}
            />
            {enCurso ? (
              <Boton variante="secundario" onClick={() => control.current?.abort()}>
                Detener
              </Boton>
            ) : (
              <Boton type="submit" disabled={!borrador.trim()}>
                Enviar
              </Boton>
            )}
          </div>
          <p id={`${idComposer}-ayuda`} className="text-xs text-neutral-700">
            Enter envía; Mayús + Enter hace un salto de línea.
            {borrador.length >= AVISO_LARGO
              ? ` ${borrador.length} de ${LARGO_MAXIMO_MENSAJE_CHAT} caracteres.`
              : null}
          </p>
        </form>
      </div>

      <Comparacion
        tarjetas={enComparacion}
        abierta={comparacionAbierta}
        alCerrar={() => setComparacionAbierta(false)}
        alQuitar={(id) => alComparar(id, false)}
      />
    </div>
  );
}

function esSinSesion(error: unknown): boolean {
  return esError(error, 'sin_sesion') || (error instanceof ErrorApi && error.estado === 401);
}

function RespuestaAsesor({
  mensaje,
  tarjetas,
  comparar,
  alComparar,
  alOtraOpcion,
  alReintentarTarjetas,
}: {
  mensaje: MensajeAsesor;
  tarjetas: Record<string, Datos>;
  comparar: string[];
  alComparar: (id: string, elegido: boolean) => void;
  alOtraOpcion: ((t: Datos) => void) | null;
  alReintentarTarjetas: () => void;
}) {
  const { respuesta } = mensaje;
  const partes = textos(respuesta.partes);
  const ahora = actividad(respuesta);
  const lista = mensaje.ids.flatMap((id) => tarjetas[id] ?? []);
  return (
    <article className="flex flex-col gap-3" aria-busy={respuesta.fin === 'abierta' || undefined}>
      <h2 className="sr-only">El asesor dijo</h2>
      {partes.map((p) =>
        p.guardian ? (
          <Aviso key={p.id} tono="info">
            <TextoAsesor texto={p.texto} />
          </Aviso>
        ) : (
          <div
            key={p.id}
            className="max-w-[95%] rounded-lg bg-white px-4 py-3 shadow-sm ring-1 ring-neutral-200"
          >
            <TextoAsesor texto={p.texto} />
          </div>
        ),
      )}
      {ahora ? (
        <p className="flex items-center gap-2 text-sm text-neutral-700">
          <span
            aria-hidden="true"
            className="size-2 rounded-full bg-neutral-500 motion-safe:animate-pulse"
          />
          {ahora}
        </p>
      ) : null}
      {respuesta.fin === 'detenida' ? (
        <p className="text-sm text-neutral-700">Respuesta detenida.</p>
      ) : null}
      {respuesta.fin === 'error' ? (
        <Aviso tono="error">
          {respuesta.error}
          <Contacto className="mt-1" />
        </Aviso>
      ) : null}
      {mensaje.tarjetas === 'cargando' ? (
        <p className="text-sm text-neutral-700">Cargando los productos…</p>
      ) : null}
      {mensaje.tarjetas === 'error' ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>No pudimos mostrar los productos.</span>
          <Boton variante="enlace" onClick={alReintentarTarjetas}>
            Intentar de nuevo
          </Boton>
        </div>
      ) : null}
      {lista.length > 0 ? (
        <section aria-label="Productos recomendados" className="grid gap-3 sm:grid-cols-2">
          {lista.map((t) => (
            <TarjetaProducto
              key={t.id}
              tarjeta={t}
              comparando={comparar.includes(t.id)}
              compararLleno={comparar.length >= MAX_COMPARAR}
              alComparar={alComparar}
              alOtraOpcion={alOtraOpcion}
            />
          ))}
        </section>
      ) : null}
    </article>
  );
}
