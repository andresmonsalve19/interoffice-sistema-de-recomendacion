'use client';

import { type ComponentProps, type ReactNode, useId } from 'react';

/**
 * Controles de la web del cliente, con las mismas reglas de accesibilidad del panel
 * (apps/admin/src/componentes/ui.tsx, WCAG 2.2 AA): etiqueta visible, ayuda y error ligados con
 * `aria-describedby`, áreas de toque de 44 px y foco visible.
 */

/** Anillo de foco visible y con contraste suficiente sobre fondo claro (WCAG 2.4.7 y 2.4.11). */
export const FOCO =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700';

type PropsCampo = Omit<ComponentProps<'input'>, 'id' | 'className' | 'aria-describedby'> & {
  etiqueta: string;
  /** Ayuda permanente bajo el campo. */
  ayuda?: ReactNode;
  /** Error del campo: se anuncia y marca el campo como inválido. */
  error?: string | null;
  /** Id de otro texto que también describe el campo (un párrafo de la pantalla, por ejemplo). */
  describidoPor?: string;
};

/**
 * Ayuda y error de un control, ligados con `aria-describedby`: el error va primero, para que el
 * lector de pantalla lo lea antes que la ayuda permanente.
 */
function useDescripcion(
  ayuda: ReactNode,
  error: string | null | undefined,
  describidoPor?: string,
  sangria = '',
) {
  const id = useId();
  const idAyuda = `${id}-ayuda`;
  const idError = `${id}-error`;
  const descrito = [error ? idError : null, ayuda ? idAyuda : null, describidoPor ?? null]
    .filter(Boolean)
    .join(' ');
  const textos = (
    <>
      {error ? (
        <p id={idError} className={`text-sm font-medium text-red-800 ${sangria}`}>
          {error}
        </p>
      ) : null}
      {ayuda ? (
        <p id={idAyuda} className={`text-sm text-neutral-700 ${sangria}`}>
          {ayuda}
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

/** Campo con etiqueta visible, ayuda y error ligados con `aria-describedby`. */
export function Campo({ etiqueta, ayuda, error, describidoPor, ...props }: PropsCampo) {
  const { id, props: aria, textos } = useDescripcion(ayuda, error, describidoPor);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-neutral-900">
        {etiqueta}
      </label>
      <input
        id={id}
        {...aria}
        className={`min-h-11 rounded-md border bg-white px-3 py-2 text-base text-neutral-900 placeholder:text-neutral-500 read-only:bg-neutral-100 disabled:bg-neutral-100 ${
          // neutral-500 sobre blanco: 4,7:1 (WCAG 1.4.11 pide 3:1 para el borde del campo).
          error ? 'border-red-700' : 'border-neutral-500'
        } ${FOCO}`}
        {...props}
      />
      {textos}
    </div>
  );
}

type PropsCasilla = Omit<ComponentProps<'input'>, 'id' | 'className' | 'type'> & {
  /** Nombre corto de la casilla; un texto largo va en `ayuda`. */
  etiqueta: ReactNode;
  /** Texto que la describe, visible bajo la etiqueta (por ejemplo, una autorización completa). */
  ayuda?: ReactNode;
  error?: string | null;
};

/**
 * Casilla de verificación: toda la fila es la etiqueta, así el área de toque pasa de 44 px
 * (WCAG 2.5.8). El nombre es corto y el texto largo la describe (WCAG 2.5.3 y 3.3.2).
 */
export function Casilla({ etiqueta, ayuda, error, ...props }: PropsCasilla) {
  // La sangría alinea los textos con la etiqueta (la casilla ocupa 44 px más el espacio).
  const { id, props: aria, textos } = useDescripcion(ayuda, error, undefined, 'pl-14');
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="flex cursor-pointer items-start gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center">
          <input
            id={id}
            type="checkbox"
            {...aria}
            className={`size-5 accent-neutral-900 ${FOCO}`}
            {...props}
          />
        </span>
        <span className="py-2.5 text-base font-medium text-neutral-900">{etiqueta}</span>
      </label>
      {textos}
    </div>
  );
}

type PropsOpciones<T extends string> = {
  leyenda: string;
  nombre: string;
  valor: T;
  /** Opciones `[valor, texto]`. */
  opciones: readonly (readonly [T, string])[];
  alCambiar: (valor: T) => void;
  /** Mientras se envía: no cambia (los campos de texto quedan de solo lectura). */
  bloqueado?: boolean;
};

/**
 * Grupo de botones de opción con su leyenda: elegir no envía ni cambia de pantalla (WCAG 3.2.2).
 * Cada opción tiene 44 px de alto.
 */
export function Opciones<T extends string>({
  leyenda,
  nombre,
  valor,
  opciones,
  alCambiar,
  bloqueado = false,
}: PropsOpciones<T>) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium text-neutral-900">{leyenda}</legend>
      <div className="flex flex-wrap gap-2">
        {opciones.map(([opcion, texto]) => (
          <label
            key={opcion}
            className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-neutral-500 bg-white px-3 has-checked:border-neutral-900 has-checked:bg-neutral-100 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-sky-700"
          >
            <input
              type="radio"
              name={nombre}
              value={opcion}
              checked={valor === opcion}
              onChange={() => {
                if (!bloqueado) alCambiar(opcion);
              }}
              aria-disabled={bloqueado || undefined}
              className="size-4 accent-neutral-900 focus-visible:outline-none"
            />
            <span className="text-base text-neutral-900">{texto}</span>
          </label>
        ))}
      </div>
    </fieldset>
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
  /** Solo un símbolo (− o +): al menos 44 × 44 px. */
  icono?: boolean;
};

const VARIANTES = {
  // Ocupado (aria-disabled) conserva el contraste del texto: solo cambia el fondo y el cursor.
  principal:
    'bg-neutral-900 text-white hover:bg-neutral-700 disabled:bg-neutral-500 aria-disabled:bg-neutral-700',
  // Marcado (aria-pressed): relleno oscuro, que se distingue del borde a la vista (WCAG 1.4.11).
  secundario:
    'border border-neutral-500 bg-white text-neutral-900 hover:bg-neutral-100 disabled:text-neutral-500 aria-disabled:bg-neutral-100 aria-pressed:border-neutral-900 aria-pressed:bg-neutral-900 aria-pressed:text-white aria-pressed:hover:bg-neutral-700',
  peligro: 'bg-red-800 text-white hover:bg-red-700 disabled:bg-red-400 aria-disabled:bg-red-700',
  // Sin acción (aria-disabled): sin subrayado y en gris oscuro (7:1), así no parece un enlace.
  enlace:
    'text-sky-800 underline underline-offset-2 hover:text-sky-950 disabled:text-neutral-500 aria-disabled:text-neutral-700 aria-disabled:no-underline',
} as const;

export function Boton({
  variante = 'principal',
  ocupado = false,
  textoOcupado,
  ancho = false,
  icono = false,
  disabled,
  children,
  type = 'button',
  onClick,
  'aria-disabled': ariaDisabled,
  ...props
}: PropsBoton) {
  const forma =
    variante === 'enlace'
      ? 'min-h-11 px-1'
      : `min-h-11 rounded-md py-2 font-medium ${icono ? 'min-w-11 px-3' : 'px-4'}`;
  return (
    <button
      type={type}
      disabled={disabled}
      // Ocupado o marcado por quien lo usa: un valor no borra al otro.
      aria-disabled={ocupado || ariaDisabled || undefined}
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
  className = '',
}: {
  mensaje: string | null;
  tono?: keyof typeof TONOS;
  id?: string;
  /** Clases del contenedor; vacío no ocupa lugar, así que el espacio va con el mensaje. */
  className?: string;
}) {
  const esError = tono === 'error';
  return (
    <div id={id} className={className}>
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
