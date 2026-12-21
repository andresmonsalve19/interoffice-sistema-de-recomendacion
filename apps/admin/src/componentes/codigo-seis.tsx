'use client';

import {
  type ClipboardEvent,
  type KeyboardEvent,
  type Ref,
  useId,
  useImperativeHandle,
  useRef,
} from 'react';
import {
  borrar,
  casillasDe,
  digitosDe,
  escribir,
  escritoEn,
  LARGO_CODIGO,
  valorDe,
} from '../lib/codigo-seis';
import { AYUDA } from './ui';

/** Lo que se puede hacer desde afuera: enfocar la primera casilla vacía y leer el código. */
export interface ControlCodigoSeis {
  focus: () => void;
  /**
   * Los números que se ven en las casillas, leídos del DOM: cubre a un gestor de contraseñas que
   * las llena sin avisar a React.
   */
  valor: () => string;
}

/**
 * El código de 6 números de la app autenticadora en seis casillas (diseño `.otp`). Cada número
 * queda en su casilla (lib/codigo-seis.ts): escribir pasa a la siguiente, el retroceso borra y
 * vuelve, las flechas mueven el foco y un código entero, pegado o el que ofrece el teléfono, las
 * llena todas. La primera casilla pide `one-time-code`.
 *
 * `valor` es el valor guardado (con `_` en las vacías); el formulario recibe solo los números en
 * el campo oculto `nombre`. Cada casilla se nombra «Número N de 6» y queda descrita por la ayuda
 * y el error.
 */
export function CodigoSeis({
  ref,
  etiqueta,
  ayuda,
  error,
  valor,
  alCambiar,
  nombre = 'codigo',
  soloLectura = false,
  centrado = false,
  grande = false,
}: {
  ref?: Ref<ControlCodigoSeis>;
  etiqueta: string;
  ayuda?: string | undefined;
  error?: string | null;
  valor: string;
  alCambiar: (valor: string) => void;
  nombre?: string;
  soloLectura?: boolean;
  /** Las casillas en el centro, para un diálogo centrado. */
  centrado?: boolean;
  /** Casillas de 58 px de alto, como en el ingreso; las de los diálogos miden 52. */
  grande?: boolean;
}) {
  const id = useId();
  const elementos = useRef<(HTMLInputElement | null)[]>([]);
  const casillas = casillasDe(valor);
  const idAyuda = `${id}-ayuda`;
  const idError = `${id}-error`;
  const descrito = [ayuda ? idAyuda : null, error ? idError : null].filter(Boolean).join(' ');

  useImperativeHandle(ref, () => ({
    focus: () => {
      const vacia = casillas.findIndex((c) => c === '');
      elementos.current[vacia === -1 ? 0 : vacia]?.focus();
    },
    valor: () => {
      const enPantalla = elementos.current.map((e) => (e?.value ?? '').replace(/\D/g, ''));
      return enPantalla.every((d) => d.length === 1) ? enPantalla.join('') : digitosDe(casillas);
    },
  }));

  function aplicar(resultado: { casillas: string[]; foco: number }) {
    alCambiar(valorDe(resultado.casillas));
    elementos.current[resultado.foco]?.focus();
  }

  function alTecla(indice: number, evento: KeyboardEvent<HTMLInputElement>) {
    if (soloLectura) return;
    if (evento.key === 'Backspace') {
      evento.preventDefault();
      aplicar(borrar(casillas, indice));
    } else if (evento.key === 'Delete') {
      evento.preventDefault();
      const nuevas = [...casillas];
      nuevas[indice] = '';
      alCambiar(valorDe(nuevas));
    } else if (evento.key === 'ArrowLeft' && indice > 0) {
      evento.preventDefault();
      elementos.current[indice - 1]?.focus();
    } else if (evento.key === 'ArrowRight' && indice < LARGO_CODIGO - 1) {
      evento.preventDefault();
      elementos.current[indice + 1]?.focus();
    }
  }

  function alPegar(indice: number, evento: ClipboardEvent<HTMLInputElement>) {
    evento.preventDefault();
    if (soloLectura) return;
    aplicar(escribir(casillas, indice, evento.clipboardData.getData('text')));
  }

  return (
    <div className="flex flex-col gap-1.5">
      {/* En el ingreso el título y la ayuda ya lo explican: la etiqueta solo la lee el lector. */}
      <span
        id={`${id}-etiqueta`}
        className={grande ? 'sr-only' : 'text-sm font-semibold text-tinta'}
      >
        {etiqueta}
      </span>
      <div
        role="group"
        aria-labelledby={`${id}-etiqueta`}
        className={`grid grid-cols-6 gap-2 ${grande ? '' : 'w-full max-w-[304px]'} ${centrado ? 'mx-auto' : ''}`}
      >
        {casillas.map((digito, indice) => (
          <input
            // El orden de las casillas no cambia nunca.
            key={indice}
            ref={(elemento) => {
              elementos.current[indice] = elemento;
            }}
            value={digito}
            onChange={(evento) => {
              if (soloLectura) return;
              const escrito = escritoEn(digito, evento.target.value);
              if (escrito === '') {
                const nuevas = [...casillas];
                nuevas[indice] = '';
                alCambiar(valorDe(nuevas));
              } else {
                aplicar(escribir(casillas, indice, escrito));
              }
            }}
            onKeyDown={(evento) => alTecla(indice, evento)}
            onPaste={(evento) => alPegar(indice, evento)}
            onFocus={(evento) => evento.currentTarget.select()}
            aria-label={`Número ${indice + 1} de ${LARGO_CODIGO}`}
            aria-invalid={error ? true : undefined}
            aria-describedby={descrito || undefined}
            inputMode="numeric"
            autoComplete={indice === 0 ? 'one-time-code' : 'off'}
            pattern="[0-9]*"
            readOnly={soloLectura}
            // `outline-transparent`: con colores forzados del sistema el contorno sí se ve.
            className={`cifra w-full min-w-0 rounded-campo border-[1.5px] bg-white text-center text-tinta outline-2 outline-transparent focus:border-indigo focus:shadow-[0_0_0_3px_rgb(45_49_140/0.22)] read-only:bg-arena-media ${
              error ? 'border-error' : 'border-borde-campo'
            } ${grande ? 'h-[58px] font-titulo text-2xl font-semibold' : 'h-[52px] text-xl font-semibold'}`}
          />
        ))}
      </div>
      <input type="hidden" name={nombre} value={digitosDe(casillas)} />
      {ayuda ? (
        <p id={idAyuda} className={AYUDA}>
          {ayuda}
        </p>
      ) : null}
      {error ? (
        <p id={idError} className="text-[13px] font-semibold text-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
