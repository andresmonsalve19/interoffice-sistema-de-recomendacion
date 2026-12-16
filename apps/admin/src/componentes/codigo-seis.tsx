'use client';

import {
  type ClipboardEvent,
  type KeyboardEvent,
  type Ref,
  useId,
  useImperativeHandle,
  useRef,
} from 'react';
import { AYUDA } from './ui';

const LARGO = 6;

/** Lo que se puede hacer desde afuera: llevar el foco a la primera casilla vacía. */
export interface ControlCodigoSeis {
  focus: () => void;
}

/**
 * El código de 6 números de la app autenticadora en seis casillas (diseño `.otp`). Escribir pasa a
 * la siguiente, borrar vuelve a la anterior, las flechas mueven el foco y pegar el código completo
 * lo reparte. La primera casilla pide `one-time-code`, para que el teléfono lo ofrezca.
 *
 * El valor también va en un campo oculto con `name`, así el formulario lo lee con `FormData`.
 * Cada casilla se nombra «Número N de 6» y todas quedan descritas por la ayuda y el error.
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
  /** Casillas de 58 px, como en el ingreso; las de los diálogos miden 52 × 44. */
  grande?: boolean;
}) {
  const id = useId();
  const casillas = useRef<(HTMLInputElement | null)[]>([]);
  const digitos = Array.from({ length: LARGO }, (_, i) => valor.replace(/\D/g, '')[i] ?? '');
  const idAyuda = `${id}-ayuda`;
  const idError = `${id}-error`;
  const descrito = [ayuda ? idAyuda : null, error ? idError : null].filter(Boolean).join(' ');

  useImperativeHandle(ref, () => ({
    focus: () => {
      const vacia = digitos.findIndex((d) => d === '');
      casillas.current[vacia === -1 ? 0 : vacia]?.focus();
    },
  }));

  function poner(desde: number, texto: string) {
    const nuevos = [...digitos];
    const limpio = texto.replace(/\D/g, '').slice(0, LARGO - desde);
    for (let i = 0; i < limpio.length; i++) nuevos[desde + i] = limpio[i] ?? '';
    alCambiar(nuevos.join(''));
    const siguiente = Math.min(desde + limpio.length, LARGO - 1);
    casillas.current[siguiente]?.focus();
  }

  function alTecla(indice: number, evento: KeyboardEvent<HTMLInputElement>) {
    if (soloLectura) return;
    if (evento.key === 'Backspace' && !digitos[indice] && indice > 0) {
      evento.preventDefault();
      const nuevos = [...digitos];
      nuevos[indice - 1] = '';
      alCambiar(nuevos.join(''));
      casillas.current[indice - 1]?.focus();
    } else if (evento.key === 'ArrowLeft' && indice > 0) {
      evento.preventDefault();
      casillas.current[indice - 1]?.focus();
    } else if (evento.key === 'ArrowRight' && indice < LARGO - 1) {
      evento.preventDefault();
      casillas.current[indice + 1]?.focus();
    }
  }

  function alPegar(indice: number, evento: ClipboardEvent<HTMLInputElement>) {
    if (soloLectura) return;
    evento.preventDefault();
    poner(indice, evento.clipboardData.getData('text'));
  }

  return (
    <div className="flex flex-col gap-1.5">
      <span id={`${id}-etiqueta`} className="text-sm font-semibold text-tinta">
        {etiqueta}
      </span>
      <div
        role="group"
        aria-labelledby={`${id}-etiqueta`}
        className={grande ? 'grid grid-cols-6 gap-2' : 'flex gap-2'}
      >
        {digitos.map((digito, indice) => (
          <input
            // El orden de las casillas no cambia nunca.
            key={indice}
            ref={(elemento) => {
              casillas.current[indice] = elemento;
            }}
            value={digito}
            onChange={(evento) => {
              const limpio = evento.target.value.replace(/\D/g, '');
              if (limpio === '') {
                const nuevos = [...digitos];
                nuevos[indice] = '';
                alCambiar(nuevos.join(''));
              } else {
                // La primera casilla recibe el código completo cuando el teléfono lo ofrece.
                poner(indice, indice === 0 && limpio.length > 1 ? limpio : limpio.slice(-1));
              }
            }}
            onKeyDown={(evento) => alTecla(indice, evento)}
            onPaste={(evento) => alPegar(indice, evento)}
            onFocus={(evento) => evento.currentTarget.select()}
            aria-label={`Número ${indice + 1} de ${LARGO}`}
            aria-invalid={error ? true : undefined}
            aria-describedby={descrito || undefined}
            inputMode="numeric"
            autoComplete={indice === 0 ? 'one-time-code' : 'off'}
            pattern="[0-9]*"
            maxLength={indice === 0 ? LARGO : 1}
            readOnly={soloLectura}
            className={`cifra rounded-campo border-[1.5px] bg-white text-center text-tinta outline-none focus:border-indigo focus:shadow-[0_0_0_3px_rgb(45_49_140/0.22)] read-only:bg-arena-media ${
              error ? 'border-error' : 'border-[#8C8FA6]'
            } ${grande ? 'h-[58px] w-full font-titulo text-2xl font-semibold' : 'h-[52px] w-11 text-xl font-semibold'}`}
          />
        ))}
      </div>
      <input type="hidden" name={nombre} value={digitos.join('')} />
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
