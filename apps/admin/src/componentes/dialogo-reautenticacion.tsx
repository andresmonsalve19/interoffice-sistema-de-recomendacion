'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import { ErrorPanel, mensajeDe, pedirApi } from '../lib/api';
import {
  esTotpValido,
  MAX_CONTRASENA,
  normalizarTotp,
  type RespuestaReautenticar,
} from '../lib/contrato';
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
}: Props) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const campoContrasena = useRef<HTMLInputElement>(null);
  const campoCodigo = useRef<HTMLInputElement>(null);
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
    const codigoInvalido = !esTotpValido(codigo);
    setErrorContrasena(faltaContrasena ? 'Escriba su contraseña.' : null);
    setErrorCodigo(
      codigoInvalido ? 'Escriba los 6 dígitos que muestra su app autenticadora.' : null,
    );
    if (faltaContrasena || codigoInvalido) {
      (faltaContrasena ? campoContrasena : campoCodigo).current?.focus();
      return;
    }
    setMensaje(null);
    enviandoRef.current = true;
    setEnviando(true);
    try {
      const respuesta = await pedirApi<RespuestaReautenticar>('auth/reautenticar', {
        cuerpo: { contrasena, codigo: normalizarTotp(codigo) },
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
      campoContrasena.current?.focus();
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
      className="m-auto w-[min(100%-2rem,28rem)] rounded-lg border border-neutral-300 bg-white p-0 text-neutral-900 shadow-xl backdrop:bg-neutral-950/50"
    >
      <form
        method="post"
        onSubmit={(evento) => void enviar(evento)}
        className="flex flex-col gap-4 p-4 sm:p-6"
        noValidate
      >
        <h2 id="titulo-reautenticacion" className="text-lg font-semibold">
          Confirme que es usted
        </h2>
        <div
          id="descripcion-reautenticacion"
          className="flex flex-col gap-2 text-sm text-neutral-700"
        >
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
        />
        <Campo
          ref={campoCodigo}
          etiqueta="Código de 6 dígitos"
          name="codigo"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9 ]*"
          required
          maxLength={7}
          value={codigo}
          onChange={(evento) => setCodigo(evento.target.value)}
          error={errorCodigo}
          readOnly={enviando}
        />
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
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
