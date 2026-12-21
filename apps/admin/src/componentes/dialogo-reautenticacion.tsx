'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import { ErrorPanel, mensajeDe, pedirApi } from '../lib/api';
import {
  esTotpValido,
  MAX_CONTRASENA,
  normalizarTotp,
  type RespuestaReautenticar,
} from '../lib/contrato';
import { CodigoSeis, type ControlCodigoSeis } from './codigo-seis';
import { Boton, Campo, RegionMensaje } from './ui';

interface Props {
  abierto: boolean;
  /** Qué se va a hacer («cambiar la contraseña»); `null` si no se dijo. */
  accion: string | null;
  /** Token CSRF vigente: la reautenticación es un cambio con sesión. */
  csrf: () => string | null;
  alConfirmar: (respuesta: RespuestaReautenticar) => void;
  alCancelar: () => void;
  /** La API cerró la sesión (p. ej. el fallo que alcanzó el umbral de bloqueo). */
  alPerderSesion: () => void;
  /** El correo de la sesión: el gestor de contraseñas sabe de qué cuenta es la contraseña. */
  correo: string;
}

/**
 * Pide contraseña y código TOTP antes de una acción sensible (docs/03 §12). Es un `<dialog>`
 * modal nativo: atrapa el foco, Escape cancela y al cerrar el foco vuelve a quien lo abrió.
 * Es uno solo para todo el panel: si dos acciones lo piden a la vez, la confirmación sirve
 * para ambas y la explicación es la de la primera (docs/03 §17).
 */
export function DialogoReautenticacion({
  abierto,
  accion,
  csrf,
  alConfirmar,
  alCancelar,
  alPerderSesion,
  correo,
}: Props) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const campoContrasena = useRef<HTMLInputElement>(null);
  const campoCodigo = useRef<ControlCodigoSeis | null>(null);
  const [contrasena, setContrasena] = useState('');
  const [codigo, setCodigo] = useState('');
  const [errorContrasena, setErrorContrasena] = useState<string | null>(null);
  const [errorCodigo, setErrorCodigo] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const enviandoRef = useRef(false);
  const abiertoRef = useRef(abierto);

  useEffect(() => {
    abiertoRef.current = abierto;
    const elemento = dialogo.current;
    if (!elemento) return;
    if (abierto && !elemento.open) {
      setContrasena('');
      setCodigo('');
      setErrorContrasena(null);
      setErrorCodigo(null);
      setMensaje(null);
      elemento.showModal();
    } else if (!abierto && elemento.open) {
      elemento.close();
    }
  }, [abierto]);

  function cancelar() {
    if (enviandoRef.current) return;
    alCancelar();
  }

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviandoRef.current) return;
    const faltaContrasena = contrasena.length === 0;
    const escrito = campoCodigo.current?.valor() ?? codigo;
    const codigoInvalido = !esTotpValido(escrito);
    setErrorContrasena(faltaContrasena ? 'Escriba su contraseña.' : null);
    setErrorCodigo(
      codigoInvalido ? 'Escriba los 6 dígitos que muestra su app autenticadora.' : null,
    );
    if (faltaContrasena || codigoInvalido) {
      // Después de pintar el error, para que el lector lo lea con el campo (WCAG 3.3.1).
      requestAnimationFrame(() =>
        (faltaContrasena ? campoContrasena : campoCodigo).current?.focus(),
      );
      return;
    }
    setMensaje(null);
    enviandoRef.current = true;
    setEnviando(true);
    try {
      const respuesta = await pedirApi<RespuestaReautenticar>('auth/reautenticar', {
        cuerpo: { contrasena, codigo: normalizarTotp(escrito) },
        csrf: csrf(),
      });
      setContrasena('');
      setCodigo('');
      alConfirmar(respuesta);
    } catch (error) {
      if (error instanceof ErrorPanel && error.codigo === 'no_autenticado') {
        alPerderSesion();
        return;
      }
      setMensaje(mensajeDe(error));
      setCodigo('');
      // El foco vuelve al formulario: no se queda en el botón ni cae al <body>.
      requestAnimationFrame(() => campoContrasena.current?.focus());
    } finally {
      enviandoRef.current = false;
      setEnviando(false);
    }
  }

  return (
    <dialog
      ref={dialogo}
      aria-labelledby="titulo-reautenticacion"
      aria-describedby="descripcion-reautenticacion"
      onCancel={(evento) => {
        evento.preventDefault();
        cancelar();
      }}
      onClose={() => {
        // Si el navegador lo cerró por su cuenta, la acción pendiente no puede quedar colgada.
        if (abiertoRef.current) alCancelar();
      }}
      className="m-auto max-h-[calc(100dvh-64px)] w-[min(100%-2.5rem,480px)] animate-[m-caja_.22s_cubic-bezier(.2,.8,.2,1)] rounded-dialogo border-0 bg-white p-0 text-tinta shadow-dialogo backdrop:bg-tinta/48 backdrop:backdrop-blur-[3px] motion-reduce:animate-none"
    >
      <form
        method="post"
        onSubmit={(evento) => void enviar(evento)}
        // Todo centrado (pedido del usuario): el escudo, los textos, los campos y los botones.
        className="flex flex-col items-stretch gap-3 px-[26px] pt-7 pb-[22px] text-center"
        noValidate
      >
        <IconoDialogo />
        <h2 id="titulo-reautenticacion" className="text-xl leading-snug font-bold text-tinta">
          Confirme que es usted
        </h2>
        <div id="descripcion-reautenticacion" className="flex flex-col gap-2 text-sm text-suave">
          <p>
            {accion
              ? `Para ${accion}, confirme con su contraseña y un código de la app autenticadora.`
              : 'Esta acción es sensible: pide su contraseña y un código de la app autenticadora.'}
          </p>
          <p>
            El código con el que entró ya no sirve. Si es el mismo que ve ahora, espere a que la app
            muestre el siguiente.
          </p>
        </div>
        <RegionMensaje mensaje={mensaje} />
        {/* El usuario de la cuenta, para el gestor de contraseñas (ASVS 6.2.7). */}
        <input type="email" name="usuario" autoComplete="username" value={correo} readOnly hidden />
        <Campo
          ref={campoContrasena}
          etiqueta="Contraseña"
          type="password"
          name="contrasena"
          autoComplete="current-password"
          required
          maxLength={MAX_CONTRASENA}
          value={contrasena}
          onChange={(evento) => setContrasena(evento.target.value)}
          error={errorContrasena}
          readOnly={enviando}
          textoCentrado
        />
        <CodigoSeis
          ref={campoCodigo}
          etiqueta="Código de su aplicación"
          valor={codigo}
          alCambiar={setCodigo}
          error={errorCodigo}
          soloLectura={enviando}
          centrado
        />
        <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-center">
          <Boton variante="secundario" onClick={cancelar} aria-disabled={enviando || undefined}>
            Cancelar
          </Boton>
          <Boton type="submit" ocupado={enviando} textoOcupado="Confirmando…">
            Confirmar
          </Boton>
        </div>
      </form>
    </dialog>
  );
}

/** Diseño `.modal-ico.ind`: el escudo con la marca, en un círculo lila. */
function IconoDialogo() {
  return (
    <span
      aria-hidden="true"
      className="mx-auto mb-1 grid size-[52px] flex-none place-items-center rounded-full bg-lila text-indigo"
    >
      <svg
        width="26"
        height="26"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 3l8 3v6c0 4.8-3.4 8-8 9-4.6-1-8-4.2-8-9V6l8-3z" />
        <path d="M9 12l2 2 4-4" />
      </svg>
    </span>
  );
}
