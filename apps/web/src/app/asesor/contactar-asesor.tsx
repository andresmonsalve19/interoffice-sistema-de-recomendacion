'use client';

import {
  LARGO_MAXIMO_COMENTARIO_SOLICITUD,
  numeroVisible,
  type SolicitudAsesorCreada,
} from '@interoffice/shared';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { Aviso, Boton, FOCO, RegionMensaje } from '../../componentes/ui';
import { ErrorApi, esError, mensajeDe } from '../../lib/api';
import { mostrarEnSuCaja } from '../../lib/desplazar';
import { pedirAsesor } from '../../lib/solicitud-asesor';

const esSinSesion = (e: unknown) =>
  esError(e, 'sin_sesion') || (e instanceof ErrorApi && e.estado === 401);

/**
 * «Contactar asesor» (ADR-050): el botón abre un comentario opcional y, al enviarlo, a los
 * asesores les llega un correo con la solicitud. Va en «Hablar con un asesor», en la vista
 * «Contacto» y debajo de la última respuesta de Offi cuando ya hay productos en la cotización.
 */
export function ContactarAsesor({
  ancho = false,
  alSinSesion,
}: {
  /** El botón ocupa todo el ancho (la tarjeta y la vista de contacto). */
  ancho?: boolean;
  /** La sesión venció: se vuelve al inicio. */
  alSinSesion: () => void;
}) {
  const id = useId();
  const [abierto, setAbierto] = useState(false);
  const [comentario, setComentario] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enviada, setEnviada] = useState<SolicitudAsesorCreada | null>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  const boton = useRef<HTMLButtonElement>(null);
  const resultado = useRef<HTMLDivElement>(null);
  const formulario = useRef<HTMLFormElement>(null);

  // El botón desaparece al abrir y el formulario al enviar: el foco sigue a lo que queda
  // (WCAG 2.4.3).
  useEffect(() => {
    if (!abierto) return;
    campo.current?.focus({ preventScroll: true });
    // Dentro de «Mi cotización» se desplaza su caja; el chat no se mueve.
    mostrarEnSuCaja(formulario.current, 'cerca');
  }, [abierto]);
  useEffect(() => {
    if (enviada) resultado.current?.focus();
  }, [enviada]);

  function cancelar() {
    setAbierto(false);
    setError(null);
    requestAnimationFrame(() => boton.current?.focus());
  }

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enviando) return;
    setEnviando(true);
    setError(null);
    try {
      setEnviada(await pedirAsesor(comentario));
      setAbierto(false);
    } catch (e) {
      if (esSinSesion(e)) return alSinSesion();
      setError(mensajeDe(e));
    } finally {
      setEnviando(false);
    }
  }

  if (enviada) {
    return (
      <div
        ref={resultado}
        tabIndex={-1}
        role="group"
        aria-labelledby={`${id}-enviada`}
        className={`rounded-md ${FOCO}`}
      >
        <Aviso tono="exito" titulo="Solicitud enviada" idTitulo={`${id}-enviada`}>
          <p>
            Enviamos su solicitud al equipo comercial. Un asesor le responde a su correo registrado,{' '}
            <span className="inline-block max-w-full break-all">{enviada.correo}</span>
            {comentario.trim() ? ', o como lo pidió en su comentario' : ''}.
          </p>
          {enviada.cotizacion !== null ? (
            <p className="mt-1">
              También le enviamos su cotización N.º&nbsp;{numeroVisible(enviada.cotizacion)}.
            </p>
          ) : null}
        </Aviso>
      </div>
    );
  }

  if (!abierto) {
    return (
      <div className={ancho ? undefined : 'mt-1'}>
        <Boton
          ref={boton}
          ancho={ancho}
          variante={ancho ? 'principal' : 'secundario'}
          onClick={() => setAbierto(true)}
        >
          Contactar asesor
        </Boton>
      </div>
    );
  }

  return (
    <form
      ref={formulario}
      onSubmit={(e) => void enviar(e)}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || enviando) return;
        // En «Mi cotización» del celular, Escape cierra esto y no el diálogo que lo contiene.
        e.preventDefault();
        e.stopPropagation();
        cancelar();
      }}
      aria-label="Contactar asesor"
      className="flex max-w-prose scroll-mb-44 flex-col gap-2 text-sm text-tinta"
    >
      <label htmlFor={`${id}-comentario`} className="font-semibold">
        ¿Para qué necesita un asesor? (opcional)
      </label>
      <p id={`${id}-ayuda`} className="text-suave">
        Un asesor recibe su solicitud y su cotización, si tiene. Si prefiere que lo llamen, escriba
        su teléfono y a qué hora.
      </p>
      <textarea
        ref={campo}
        id={`${id}-comentario`}
        value={comentario}
        rows={3}
        maxLength={LARGO_MAXIMO_COMENTARIO_SOLICITUD}
        onChange={(e) => setComentario(e.target.value)}
        aria-describedby={`${id}-ayuda ${id}-largo`}
        className={`w-full rounded-boton border border-borde-campo bg-white px-3 py-2 text-base ${FOCO}`}
      />
      <p id={`${id}-largo`} className="text-suave tabular-nums">
        {comentario.length} de {LARGO_MAXIMO_COMENTARIO_SOLICITUD} caracteres
      </p>
      <RegionMensaje mensaje={error} />
      <div className="flex flex-wrap gap-2">
        <Boton type="submit" ocupado={enviando} textoOcupado="Enviando…">
          Enviar solicitud
        </Boton>
        <Boton variante="suave" onClick={cancelar} aria-disabled={enviando || undefined}>
          Cancelar
        </Boton>
      </div>
    </form>
  );
}
