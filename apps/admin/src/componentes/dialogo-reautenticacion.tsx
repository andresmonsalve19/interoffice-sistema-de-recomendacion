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
 */
export function DialogoReautenticacion({
  abierto,
  csrf,
  alConfirmar,
  alCancelar,
  alPerderSesion,
}: Props) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const [contrasena, setContrasena] = useState('');
  const [codigo, setCodigo] = useState('');
  const [errorCodigo, setErrorCodigo] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const enviandoRef = useRef(false);

  useEffect(() => {
    const elemento = dialogo.current;
    if (!elemento) return;
    if (abierto && !elemento.open) {
      setContrasena('');
      setCodigo('');
      setErrorCodigo(null);
      setMensaje(null);
      elemento.showModal();
    } else if (!abierto && elemento.open) {
      elemento.close();
    }
  }, [abierto]);

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviandoRef.current) return;
    if (!esTotpValido(codigo)) {
      setErrorCodigo('Escriba los 6 dígitos que muestra su app autenticadora.');
      return;
    }
    setErrorCodigo(null);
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
        if (!enviandoRef.current) alCancelar();
      }}
      className="m-auto w-[min(100%-2rem,28rem)] rounded-lg border border-neutral-300 bg-white p-0 text-neutral-900 shadow-xl backdrop:bg-neutral-950/50"
    >
      <form
        onSubmit={(evento) => void enviar(evento)}
        className="flex flex-col gap-4 p-6"
        noValidate
      >
        <h2 id="titulo-reautenticacion" className="text-lg font-semibold">
          Confirme que es usted
        </h2>
        <div
          id="descripcion-reautenticacion"
          className="flex flex-col gap-2 text-sm text-neutral-700"
        >
          <p>Esta acción es sensible: pide su contraseña y un código de la app autenticadora.</p>
          <p>
            El código con el que entró ya no sirve. Si es el mismo que ve ahora, espere a que la app
            muestre el siguiente.
          </p>
        </div>
        <RegionMensaje mensaje={mensaje} />
        <Campo
          etiqueta="Contraseña"
          type="password"
          name="contrasena"
          autoComplete="current-password"
          required
          maxLength={MAX_CONTRASENA}
          value={contrasena}
          onChange={(evento) => setContrasena(evento.target.value)}
          disabled={enviando}
        />
        <Campo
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
          disabled={enviando}
        />
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Boton variante="secundario" onClick={alCancelar} disabled={enviando}>
            Cancelar
          </Boton>
          <Boton
            type="submit"
            ocupado={enviando}
            textoOcupado="Confirmando…"
            disabled={!contrasena}
          >
            Confirmar
          </Boton>
        </div>
      </form>
    </dialog>
  );
}
