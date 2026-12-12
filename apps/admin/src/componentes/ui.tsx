'use client';

import { type ComponentProps, type ReactNode, useId } from 'react';

/** Anillo de foco visible y con contraste suficiente sobre fondo claro (WCAG 2.4.7 y 2.4.11). */
export const FOCO =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700';

type PropsCampo = Omit<ComponentProps<'input'>, 'id' | 'className'> & {
  etiqueta: string;
  /** Ayuda permanente bajo el campo. */
  ayuda?: ReactNode;
  /** Error del campo: se anuncia y marca el campo como inválido. */
  error?: string | null;
};

/** Campo con etiqueta visible, ayuda y error ligados con `aria-describedby`. */
export function Campo({ etiqueta, ayuda, error, ...props }: PropsCampo) {
  const id = useId();
  const idAyuda = `${id}-ayuda`;
  const idError = `${id}-error`;
  const descrito = [ayuda ? idAyuda : null, error ? idError : null].filter(Boolean).join(' ');
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-neutral-900">
        {etiqueta}
      </label>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={descrito || undefined}
        className={`min-h-11 rounded-md border bg-white px-3 py-2 text-base text-neutral-900 placeholder:text-neutral-500 disabled:bg-neutral-100 ${
          error ? 'border-red-700' : 'border-neutral-400'
        } ${FOCO}`}
        {...props}
      />
      {ayuda ? (
        <p id={idAyuda} className="text-sm text-neutral-700">
          {ayuda}
        </p>
      ) : null}
      {error ? (
        <p id={idError} className="text-sm font-medium text-red-800">
          {error}
        </p>
      ) : null}
    </div>
  );
}

type PropsBoton = Omit<ComponentProps<'button'>, 'className'> & {
  variante?: 'principal' | 'secundario' | 'peligro' | 'enlace';
  /** Mientras se envía: deshabilitado (un doble envío cuenta como intento fallido) y anunciado. */
  ocupado?: boolean;
  textoOcupado?: string;
  ancho?: boolean;
};

const VARIANTES = {
  principal: 'bg-neutral-900 text-white hover:bg-neutral-700 disabled:bg-neutral-500',
  secundario:
    'border border-neutral-400 bg-white text-neutral-900 hover:bg-neutral-100 disabled:text-neutral-500',
  peligro: 'bg-red-800 text-white hover:bg-red-700 disabled:bg-red-400',
  enlace: 'text-sky-800 underline underline-offset-2 hover:text-sky-950 disabled:text-neutral-500',
} as const;

export function Boton({
  variante = 'principal',
  ocupado = false,
  textoOcupado,
  ancho = false,
  disabled,
  children,
  type = 'button',
  ...props
}: PropsBoton) {
  const forma =
    variante === 'enlace' ? 'min-h-11 px-1' : 'min-h-11 rounded-md px-4 py-2 font-medium';
  return (
    <button
      type={type}
      disabled={disabled || ocupado}
      aria-busy={ocupado || undefined}
      className={`${forma} ${VARIANTES[variante]} ${ancho ? 'w-full' : ''} inline-flex items-center justify-center gap-2 text-base disabled:cursor-not-allowed ${FOCO}`}
      {...props}
    >
      {ocupado && textoOcupado ? textoOcupado : children}
    </button>
  );
}

const TONOS = {
  error: 'border-red-700 bg-red-50 text-red-900',
  exito: 'border-emerald-700 bg-emerald-50 text-emerald-900',
  info: 'border-sky-700 bg-sky-50 text-sky-950',
  advertencia: 'border-amber-700 bg-amber-50 text-amber-950',
} as const;

/** Mensaje en un recuadro, sin región viva: para anunciarlo, va dentro de `RegionMensaje`. */
export function Aviso({
  tono,
  titulo,
  children,
}: {
  tono: keyof typeof TONOS;
  titulo?: string;
  children: ReactNode;
}) {
  return (
    <div className={`rounded-md border-l-4 px-4 py-3 text-sm ${TONOS[tono]}`}>
      {titulo ? <p className="font-semibold">{titulo}</p> : null}
      <div className={titulo ? 'mt-1' : undefined}>{children}</div>
    </div>
  );
}

/**
 * Región viva que siempre está en el DOM: así los lectores de pantalla anuncian el mensaje
 * cuando aparece (una región que se monta junto con su texto a veces no se anuncia).
 */
export function RegionMensaje({
  mensaje,
  tono = 'error',
}: {
  mensaje: string | null;
  tono?: keyof typeof TONOS;
}) {
  return (
    <div role={tono === 'error' ? 'alert' : 'status'} aria-atomic="true">
      {mensaje ? <Aviso tono={tono}>{mensaje}</Aviso> : null}
    </div>
  );
}

export function Tarjeta({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-neutral-300 bg-white p-6 shadow-sm ${className}`}>
      {children}
    </section>
  );
}
