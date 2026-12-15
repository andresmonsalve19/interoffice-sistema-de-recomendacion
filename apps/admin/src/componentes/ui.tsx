'use client';

import { type ComponentProps, type ReactNode, useEffect, useId, useRef } from 'react';

/** Anillo de foco visible y con contraste suficiente sobre fondo claro (WCAG 2.4.7 y 2.4.11). */
export const FOCO =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700';

type PropsCampo = Omit<ComponentProps<'input'>, 'id' | 'className'> & {
  etiqueta: string;
  /** Ayuda permanente bajo el campo. */
  ayuda?: ReactNode;
  /** Error del campo: se anuncia y marca el campo como inválido. */
  error?: string | null;
  /**
   * Muestra puntos en lugar del texto sin ser un campo de contraseña: para secretos que el
   * gestor de contraseñas del navegador no debe ofrecer guardar (las claves de IA).
   */
  enmascarado?: boolean;
};

/** Campo con etiqueta visible, ayuda y error ligados con `aria-describedby`. */
export function Campo({ etiqueta, ayuda, error, enmascarado = false, ...props }: PropsCampo) {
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
        className={`min-h-11 rounded-md border bg-white px-3 py-2 text-base text-neutral-900 placeholder:text-neutral-500 read-only:bg-neutral-100 disabled:bg-neutral-100 ${
          // neutral-500 sobre blanco: 4,7:1 (WCAG 1.4.11 pide 3:1 para el borde del campo).
          error ? 'border-red-700' : 'border-neutral-500'
        } ${enmascarado ? '[-webkit-text-security:disc]' : ''} ${FOCO}`}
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

/** Ayuda y error de un control, ligados con `aria-describedby`. */
function useDescripcion(ayuda: ReactNode, error: string | null | undefined) {
  const id = useId();
  const idAyuda = `${id}-ayuda`;
  const idError = `${id}-error`;
  const descrito = [ayuda ? idAyuda : null, error ? idError : null].filter(Boolean).join(' ');
  const textos = (
    <>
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
    </>
  );
  return {
    id,
    props: { 'aria-invalid': error ? true : undefined, 'aria-describedby': descrito || undefined },
    textos,
  };
}

const CONTROL =
  'rounded-md border bg-white px-3 py-2 text-base text-neutral-900 disabled:bg-neutral-100';

type PropsSelector = Omit<ComponentProps<'select'>, 'id' | 'className' | 'children'> & {
  etiqueta: string;
  ayuda?: ReactNode;
  error?: string | null;
  /** Opciones `[valor, texto]`. */
  opciones: readonly (readonly [string, string])[];
  /** Primera opción con valor vacío, p. ej. «Todas». */
  vacia?: string;
};

/** Lista desplegable con etiqueta visible; no cambia nada al elegir (WCAG 3.2.2). */
export function Selector({ etiqueta, ayuda, error, opciones, vacia, ...props }: PropsSelector) {
  const { id, props: aria, textos } = useDescripcion(ayuda, error);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-neutral-900">
        {etiqueta}
      </label>
      <select
        id={id}
        {...aria}
        className={`min-h-11 ${CONTROL} ${error ? 'border-red-700' : 'border-neutral-500'} ${FOCO}`}
        {...props}
      >
        {vacia === undefined ? null : <option value="">{vacia}</option>}
        {opciones.map(([valor, texto]) => (
          <option key={valor} value={valor}>
            {texto}
          </option>
        ))}
      </select>
      {textos}
    </div>
  );
}

type PropsAreaTexto = Omit<ComponentProps<'textarea'>, 'id' | 'className'> & {
  etiqueta: string;
  ayuda?: ReactNode;
  error?: string | null;
};

export function AreaTexto({ etiqueta, ayuda, error, rows = 4, ...props }: PropsAreaTexto) {
  const { id, props: aria, textos } = useDescripcion(ayuda, error);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-neutral-900">
        {etiqueta}
      </label>
      <textarea
        id={id}
        rows={rows}
        {...aria}
        // `read-only:` solo aquí: un <select> siempre cumple :read-only y se vería apagado.
        className={`${CONTROL} read-only:bg-neutral-100 ${error ? 'border-red-700' : 'border-neutral-500'} ${FOCO}`}
        {...props}
      />
      {textos}
    </div>
  );
}

type PropsCasilla = Omit<ComponentProps<'input'>, 'id' | 'className' | 'type'> & {
  etiqueta: string;
  ayuda?: ReactNode;
  error?: string | null;
};

/** Casilla de verificación con área de toque de 44 px (WCAG 2.5.8). */
export function Casilla({ etiqueta, ayuda, error, ...props }: PropsCasilla) {
  const { id, props: aria, textos } = useDescripcion(ayuda, error);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex min-h-11 items-center gap-3">
        <input
          id={id}
          type="checkbox"
          {...aria}
          className={`size-5 accent-neutral-900 ${FOCO}`}
          {...props}
        />
        <label htmlFor={id} className="text-base text-neutral-900">
          {etiqueta}
        </label>
      </div>
      {textos}
    </div>
  );
}

type PropsBoton = Omit<ComponentProps<'button'>, 'className'> & {
  variante?: 'principal' | 'secundario' | 'peligro' | 'enlace';
  /**
   * Mientras se envía: no responde (un doble envío cuenta como intento fallido) y se anuncia,
   * pero **no** se deshabilita: un botón deshabilitado pierde el foco y este cae al `<body>`
   * (WCAG 2.4.3). Quien lo usa igual protege el envío con una referencia.
   */
  ocupado?: boolean;
  textoOcupado?: string;
  ancho?: boolean;
};

const VARIANTES = {
  // Ocupado (aria-disabled) conserva el contraste del texto: solo cambia el fondo y el cursor.
  principal:
    'bg-neutral-900 text-white hover:bg-neutral-700 disabled:bg-neutral-500 aria-disabled:bg-neutral-700',
  secundario:
    'border border-neutral-500 bg-white text-neutral-900 hover:bg-neutral-100 disabled:text-neutral-500 aria-disabled:bg-neutral-100',
  peligro: 'bg-red-800 text-white hover:bg-red-700 disabled:bg-red-400 aria-disabled:bg-red-700',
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
  onClick,
  ...props
}: PropsBoton) {
  const forma =
    variante === 'enlace' ? 'min-h-11 px-1' : 'min-h-11 rounded-md px-4 py-2 font-medium';
  return (
    <button
      type={type}
      disabled={disabled}
      aria-disabled={ocupado || undefined}
      aria-busy={ocupado || undefined}
      onClick={(evento) => {
        // También evita el envío del formulario si es de tipo submit.
        if (ocupado) evento.preventDefault();
        else onClick?.(evento);
      }}
      className={`${forma} ${VARIANTES[variante]} ${ancho ? 'w-full' : ''} inline-flex items-center justify-center gap-2 text-base disabled:cursor-not-allowed ${ocupado ? 'cursor-progress' : 'aria-disabled:cursor-not-allowed'} ${FOCO}`}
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
  idTitulo,
  children,
}: {
  tono: keyof typeof TONOS;
  titulo?: string;
  /** Id del título, para nombrar un grupo con él. */
  idTitulo?: string;
  children: ReactNode;
}) {
  return (
    <div className={`rounded-md border-l-4 px-4 py-3 text-sm ${TONOS[tono]}`}>
      {titulo ? (
        <p id={idTitulo} className="font-semibold">
          {titulo}
        </p>
      ) : null}
      <div className={titulo ? 'mt-1' : undefined}>{children}</div>
    </div>
  );
}

/**
 * Regiones vivas que siempre están en el DOM, una `alert` para los errores y una `status` para
 * lo demás: así el lector de pantalla anuncia el mensaje cuando aparece. Una región que se monta
 * junto con su texto, o que cambia de rol al recibirlo, a veces no se anuncia (WCAG 4.1.3).
 * Debe quedar montada aunque cambie lo que la rodea (un paso del login, por ejemplo).
 */
export function RegionMensaje({
  mensaje,
  tono = 'error',
  id,
}: {
  mensaje: string | null;
  tono?: keyof typeof TONOS;
  id?: string;
}) {
  const esError = tono === 'error';
  return (
    <div id={id}>
      <div role="alert" aria-atomic="true">
        {mensaje && esError ? <Aviso tono="error">{mensaje}</Aviso> : null}
      </div>
      <div role="status" aria-atomic="true">
        {mensaje && !esError ? <Aviso tono={tono}>{mensaje}</Aviso> : null}
      </div>
    </div>
  );
}

export function Tarjeta({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <section
      className={`rounded-lg border border-neutral-300 bg-white p-4 shadow-sm sm:p-6 ${className}`}
    >
      {children}
    </section>
  );
}

/** Un par término–valor de una ficha, dentro de un `<dl>`. */
export function Dato({ termino, children }: { termino: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm font-medium text-neutral-700">{termino}</dt>
      <dd className="mt-0.5 text-neutral-900">{children}</dd>
    </div>
  );
}

/**
 * Confirmación en línea de una acción que no se deshace: un grupo con la pregunta como nombre y
 * el detalle como descripción, para que el lector de pantalla los lea al llegar a «Cancelar».
 * Al aparecer, el foco va a «Cancelar» (la opción segura); devolverlo al cerrar es de quien la
 * muestra.
 */
export function Confirmacion({
  titulo,
  children,
  textoConfirmar,
  textoOcupado,
  ocupado,
  peligro = true,
  alConfirmar,
  alCancelar,
}: {
  titulo: string;
  children: ReactNode;
  textoConfirmar: string;
  textoOcupado: string;
  ocupado: boolean;
  peligro?: boolean;
  alConfirmar: () => void;
  alCancelar: () => void;
}) {
  const cancelar = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    cancelar.current?.focus();
  }, []);
  return (
    <div role="group" aria-labelledby={`${id}-titulo`} aria-describedby={`${id}-cuerpo`}>
      <Aviso tono="advertencia" titulo={titulo} idTitulo={`${id}-titulo`}>
        <div id={`${id}-cuerpo`}>{children}</div>
        <div className="mt-3 flex flex-wrap gap-3">
          <Boton
            variante={peligro ? 'peligro' : 'principal'}
            ocupado={ocupado}
            textoOcupado={textoOcupado}
            onClick={alConfirmar}
          >
            {textoConfirmar}
          </Boton>
          <Boton
            ref={cancelar}
            variante="secundario"
            aria-disabled={ocupado || undefined}
            onClick={() => {
              if (!ocupado) alCancelar();
            }}
          >
            Cancelar
          </Boton>
        </div>
      </Aviso>
    </div>
  );
}
