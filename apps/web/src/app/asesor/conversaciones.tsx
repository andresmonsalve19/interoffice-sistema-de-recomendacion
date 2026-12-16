'use client';

import { RETENCION_CONVERSACIONES_DIAS } from '@interoffice/shared';
import { type Ref, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Boton, FOCO, RegionMensaje } from '../../componentes/ui';
import { ErrorApi, esError, mensajeDe } from '../../lib/api';
import {
  abrirConversacion,
  type ConversacionGuardada,
  cuando,
  listarConversaciones,
  type ResumenConversacion,
} from '../../lib/conversaciones';
import { HASH_VISTA } from './vistas';

type Estado =
  | { tipo: 'cargando' }
  | { tipo: 'error'; mensaje: string }
  | { tipo: 'lista'; conversaciones: ResumenConversacion[] };

const esSinSesion = (e: unknown) =>
  esError(e, 'sin_sesion') || (e instanceof ErrorApi && e.estado === 401);

/**
 * La vista «Conversaciones» (ADR-037): las conversaciones guardadas del cliente, la más reciente
 * primero, para volver a una y seguirla. La lista se lee cada vez que se entra a la vista; abrir
 * una la pasa a la sesión de ahora en el servidor y la carga en el chat (lo hace `alAbierta`).
 */
export function VistaConversaciones({
  refTitulo,
  actual,
  respondiendo,
  alAbierta,
  alVolver,
  alSinSesion,
}: {
  refTitulo: Ref<HTMLHeadingElement>;
  /** La conversación que está en el chat, si hay una. */
  actual: string | null;
  /** Offi está respondiendo en el chat: abrir otra cortaría la respuesta. */
  respondiendo: boolean;
  alAbierta: (conversacion: ConversacionGuardada, titulo: string) => void;
  /** Vuelve al chat sin pedir nada (la conversación ya está en pantalla). */
  alVolver: () => void;
  alSinSesion: () => void;
}) {
  const idTitulo = useId();
  const [estado, setEstado] = useState<Estado>({ tipo: 'cargando' });
  const [intento, setIntento] = useState(0);
  const [abriendo, setAbriendo] = useState<string | null>(null);
  const [errorAbrir, setErrorAbrir] = useState<string | null>(null);
  const control = useRef<AbortController | null>(null);

  /** Lee la lista otra vez; si el foco quedó en la nada (el botón se fue), va al título. */
  const recargar = useCallback(() => {
    setEstado({ tipo: 'cargando' });
    setIntento((n) => n + 1);
    requestAnimationFrame(() => {
      const enfocado = document.activeElement;
      if (!enfocado || enfocado === document.body) document.getElementById(idTitulo)?.focus();
    });
  }, [idTitulo]);

  useEffect(() => {
    const c = new AbortController();
    listarConversaciones(c.signal)
      .then((conversaciones) => setEstado({ tipo: 'lista', conversaciones }))
      .catch((e: unknown) => {
        if (c.signal.aborted) return;
        if (esSinSesion(e)) alSinSesion();
        else setEstado({ tipo: 'error', mensaje: mensajeDe(e) });
      });
    return () => c.abort();
  }, [intento, alSinSesion]);

  useEffect(() => () => control.current?.abort(), []);

  const abrir = useCallback(
    async (resumen: ResumenConversacion) => {
      if (abriendo) return;
      // La que está en pantalla no se pide otra vez: se vuelve a ella tal como está.
      if (resumen.id === actual) return alVolver();
      if (respondiendo) {
        setErrorAbrir(
          'Offi todavía está respondiendo. Espere a que termine, o deténgala en el chat, para abrir otra conversación.',
        );
        return;
      }
      control.current?.abort();
      const c = new AbortController();
      control.current = c;
      setAbriendo(resumen.id);
      setErrorAbrir(null);
      try {
        const conversacion = await abrirConversacion(resumen.id, c.signal);
        if (c.signal.aborted) return;
        alAbierta(conversacion, resumen.titulo);
      } catch (e) {
        if (c.signal.aborted) return;
        if (esSinSesion(e)) return alSinSesion();
        setErrorAbrir(mensajeDe(e));
        // Ya no está (otra pestaña la cerró, por ejemplo): se lee la lista otra vez.
        if (esError(e, 'no_encontrado')) recargar();
      } finally {
        if (control.current === c) {
          control.current = null;
          setAbriendo(null);
        }
      }
    },
    [abriendo, actual, respondiendo, alAbierta, alVolver, alSinSesion, recargar],
  );

  return (
    <section
      aria-labelledby={idTitulo}
      aria-busy={estado.tipo === 'cargando' || undefined}
      className="flex w-full max-w-[640px] flex-col gap-6"
    >
      <header className="flex flex-col gap-2">
        <h2
          id={idTitulo}
          ref={refTitulo}
          tabIndex={-1}
          className="font-titulo text-2xl font-bold text-indigo focus:outline-none"
        >
          Conversaciones
        </h2>
        <p className="text-base text-suave">
          Sus conversaciones con Offi se guardan durante {RETENCION_CONVERSACIONES_DIAS} días y
          después se borran. Abra una para leerla o seguirla donde la dejó; los precios se muestran
          con su lista de hoy.
        </p>
      </header>

      <RegionMensaje mensaje={errorAbrir} />
      {/* Montadas desde el principio, para que el lector de pantalla oiga cuando cambian. */}
      <RegionMensaje mensaje={estado.tipo === 'error' ? estado.mensaje : null} />
      <p role="status" className="sr-only">
        {estado.tipo === 'lista' ? anuncioLista(estado.conversaciones.length) : ''}
      </p>

      {estado.tipo === 'cargando' ? (
        <p className="text-suave">Cargando sus conversaciones…</p>
      ) : null}

      {estado.tipo === 'error' ? (
        <div className="flex flex-col items-start gap-3">
          <Boton variante="secundario" onClick={recargar}>
            Intentar de nuevo
          </Boton>
        </div>
      ) : null}

      {estado.tipo === 'lista' && estado.conversaciones.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-tarjeta border border-filete bg-arena-clara p-5">
          <p className="font-semibold text-tinta">Todavía no tiene conversaciones guardadas.</p>
          <p className="text-suave">
            Cuando le pregunte algo a Offi, la conversación aparecerá aquí.
          </p>
          <a
            href={HASH_VISTA.chat}
            className={`inline-flex min-h-11 items-center rounded-sm font-semibold text-marino underline underline-offset-[3px] hover:text-indigo ${FOCO}`}
          >
            Hablar con Offi
          </a>
        </div>
      ) : null}

      {estado.tipo === 'lista' && estado.conversaciones.length > 0 ? (
        // role="list": Safari quita la semántica de lista a un <ul> sin viñetas.
        <ul
          role="list"
          className="flex flex-col divide-y divide-filete overflow-hidden rounded-tarjeta border border-filete bg-white shadow-[4px_4px_0_rgb(0_53_122/0.12)]"
        >
          {estado.conversaciones.map((c) => (
            <Fila
              key={c.id}
              resumen={c}
              actual={c.id === actual}
              abriendo={abriendo === c.id}
              ocupado={abriendo !== null}
              alAbrir={abrir}
            />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function Fila({
  resumen,
  actual,
  abriendo,
  ocupado,
  alAbrir,
}: {
  resumen: ResumenConversacion;
  actual: boolean;
  abriendo: boolean;
  ocupado: boolean;
  alAbrir: (resumen: ResumenConversacion) => Promise<void>;
}) {
  const idDetalle = useId();
  const idNombre = useId();
  const idAccion = useId();
  const preguntas = `${resumen.preguntas} ${resumen.preguntas === 1 ? 'pregunta' : 'preguntas'}`;
  return (
    <li>
      {/* Toda la fila es el botón: el título y «Abrir» son su nombre y la fecha, su descripción. */}
      <button
        type="button"
        aria-labelledby={`${idNombre} ${idAccion}`}
        aria-describedby={idDetalle}
        aria-current={actual || undefined}
        aria-busy={abriendo || undefined}
        aria-disabled={(ocupado && !abriendo) || undefined}
        onClick={() => void alAbrir(resumen)}
        className={`group flex min-h-[72px] w-full items-center gap-4 px-4 py-3 text-left hover:bg-arena-clara aria-disabled:cursor-not-allowed sm:px-5 ${abriendo ? 'cursor-progress' : ''} focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-accion-osc`}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span
            id={idNombre}
            className="line-clamp-2 font-semibold break-words text-tinta group-hover:text-indigo"
          >
            {resumen.titulo}
          </span>
          <span id={idDetalle} className="flex flex-wrap items-center gap-x-2 text-sm text-suave">
            <span>{cuando(resumen.ultimoMensaje)}</span>
            <Separador />
            <span>{preguntas}</span>
            {actual ? (
              <>
                <Separador />
                <span className="font-semibold text-accion-osc">En pantalla</span>
              </>
            ) : null}
          </span>
        </span>
        <span
          id={idAccion}
          className="shrink-0 text-sm font-semibold text-marino underline-offset-[3px] group-hover:underline"
        >
          {abriendo ? 'Abriendo…' : 'Abrir'}
        </span>
      </button>
    </li>
  );
}

/** Lo que oye el lector de pantalla cuando llega la lista. */
function anuncioLista(cuantas: number): string {
  if (cuantas === 0) return 'Todavía no tiene conversaciones guardadas.';
  return cuantas === 1 ? '1 conversación guardada.' : `${cuantas} conversaciones guardadas.`;
}

/** El punto que separa la fecha y las preguntas: el lector de pantalla oye una pausa. */
function Separador() {
  return (
    <>
      <span aria-hidden="true">·</span>
      <span className="sr-only">, </span>
    </>
  );
}
