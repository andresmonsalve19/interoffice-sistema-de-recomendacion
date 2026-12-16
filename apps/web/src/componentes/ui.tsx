'use client';

import { type ComponentProps, type ReactNode, useId } from 'react';

/**
 * Controles de la web del cliente, con las mismas reglas de accesibilidad del panel
 * (apps/admin/src/componentes/ui.tsx, WCAG 2.2 AA): etiqueta visible, ayuda y error ligados con
 * `aria-describedby`, áreas de toque de 44 px y foco visible.
 */

/** Anillo de foco visible y con contraste suficiente sobre fondo claro (WCAG 2.4.7 y 2.4.11). */
export const FOCO =
  'focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-accion-osc';

type PropsCampo = Omit<ComponentProps<'input'>, 'id' | 'className' | 'aria-describedby'> & {
  etiqueta: string;
  /** Ayuda permanente bajo el campo. */
  ayuda?: ReactNode;
  /** Error del campo: se anuncia y marca el campo como inválido. */
  error?: string | null;
  /** Id de otro texto que también describe el campo (un párrafo de la pantalla, por ejemplo). */
  describidoPor?: string;
  /** Clases extra del campo (el código, por ejemplo, va grande y espaciado). */
  claseCampo?: string;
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
        <p id={idError} className={`text-sm font-semibold text-error ${sangria}`}>
          {error}
        </p>
      ) : null}
      {ayuda ? (
        <p id={idAyuda} className={`text-sm text-suave ${sangria}`}>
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
export function Campo({
  etiqueta,
  ayuda,
  error,
  describidoPor,
  claseCampo = '',
  ...props
}: PropsCampo) {
  const { id, props: aria, textos } = useDescripcion(ayuda, error, describidoPor);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold text-tinta">
        {etiqueta}
      </label>
      <input
        id={id}
        {...aria}
        className={`min-h-[46px] rounded-boton border-[1.5px] bg-white px-3 py-2.5 text-base text-tinta placeholder:text-suave read-only:bg-arena-clara disabled:bg-arena-clara ${
          // borde-campo sobre blanco: 3,8:1 (WCAG 1.4.11 pide 3:1 para el borde del campo).
          error ? 'border-error' : 'border-borde-campo'
        } ${claseCampo} ${FOCO}`}
        {...props}
      />
      {textos}
    </div>
  );
}

type PropsSelector<T extends string> = Omit<
  ComponentProps<'select'>,
  'id' | 'className' | 'aria-describedby' | 'value' | 'onChange'
> & {
  etiqueta: string;
  valor: T;
  /** Opciones `[valor, texto]`. */
  opciones: readonly (readonly [T, string])[];
  alCambiar: (valor: T) => void;
  ayuda?: ReactNode;
  error?: string | null;
  /** Mientras se envía: no cambia (un `select` no tiene solo lectura). */
  bloqueado?: boolean;
};

/** Lista desplegable nativa con etiqueta visible: en el celular abre el selector del sistema. */
export function Selector<T extends string>({
  etiqueta,
  valor,
  opciones,
  alCambiar,
  ayuda,
  error,
  bloqueado = false,
  ...props
}: PropsSelector<T>) {
  const { id, props: aria, textos } = useDescripcion(ayuda, error);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold text-tinta">
        {etiqueta}
      </label>
      <div className="relative">
        <select
          id={id}
          {...aria}
          value={valor}
          aria-disabled={bloqueado || undefined}
          onChange={(e) => {
            const elegido = opciones.find(([opcion]) => opcion === e.target.value);
            if (!bloqueado && elegido) alCambiar(elegido[0]);
          }}
          className={`min-h-[46px] w-full cursor-pointer appearance-none rounded-boton border-[1.5px] bg-white py-2.5 pr-10 pl-3 text-base text-tinta ${
            error ? 'border-error' : 'border-borde-campo'
          } ${FOCO}`}
          {...props}
        >
          {opciones.map(([opcion, texto]) => (
            <option key={opcion} value={opcion}>
              {texto}
            </option>
          ))}
        </select>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-3 size-5 -translate-y-1/2 text-indigo"
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </div>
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
            className={`size-5 accent-accion ${FOCO}`}
            {...props}
          />
        </span>
        <span className="py-2.5 text-base font-medium text-tinta">{etiqueta}</span>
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
  /** Dos o tres opciones en una sola barra: la elegida va rellena de índigo. */
  segmentado?: boolean;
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
  segmentado = false,
}: PropsOpciones<T>) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-semibold text-tinta">{leyenda}</legend>
      <div
        className={
          segmentado
            ? 'grid auto-cols-fr grid-flow-col rounded-boton border-[1.5px] border-indigo bg-white p-0.5'
            : 'flex flex-wrap gap-2'
        }
      >
        {opciones.map(([opcion, texto]) => (
          <label
            key={opcion}
            className={
              segmentado
                ? // La elegida se ve por el relleno y por el peso del texto (WCAG 1.4.1).
                  'group/opcion flex min-h-11 forced-colors:has-checked:outline-3 forced-colors:has-checked:outline-offset-[-3px] cursor-pointer items-center justify-center rounded-[8px] px-3 text-center text-indigo has-checked:bg-indigo has-checked:text-white has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-accion-osc [&:not(:has(:checked))]:hover:bg-lila'
                : 'flex min-h-11 cursor-pointer items-center gap-2 rounded-boton border-[1.5px] border-borde-campo bg-white px-3 has-checked:border-indigo has-checked:bg-lila has-checked:text-indigo has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-accion-osc'
            }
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
              className={segmentado ? 'sr-only' : 'size-4 accent-indigo focus-visible:outline-none'}
            />
            <span
              className={`text-base ${segmentado ? 'font-medium group-has-checked/opcion:font-semibold' : 'font-medium'}`}
            >
              {texto}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

type PropsBoton = Omit<ComponentProps<'button'>, 'className'> & {
  variante?: 'principal' | 'secundario' | 'suave' | 'peligro' | 'enlace';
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
  /** La acción principal de un formulario: 50 px de alto, como en el diseño. */
  grande?: boolean;
};

const VARIANTES = {
  // Ocupado (aria-disabled) conserva el contraste del texto: solo cambia el fondo y el cursor.
  // Verde de acción con texto blanco: 4,8:1; al pasar el cursor, 6,5:1.
  principal:
    'bg-accion text-white shadow-boton hover:bg-accion-osc disabled:bg-suave disabled:shadow-none aria-disabled:bg-accion-osc',
  // Marcado (aria-pressed): relleno índigo, que se distingue del borde a la vista (WCAG 1.4.11).
  secundario:
    'border-[1.5px] border-indigo bg-white text-indigo hover:bg-lila disabled:border-borde-campo disabled:text-suave aria-disabled:bg-lila aria-pressed:bg-indigo aria-pressed:text-white aria-pressed:hover:bg-indigo-osc',
  // Acción de menos peso (cambiar el documento, pedir otro código): texto índigo, sin borde.
  suave: 'text-indigo hover:bg-lila disabled:text-suave aria-disabled:text-suave',
  peligro:
    'bg-error text-white hover:bg-error-texto disabled:bg-error/60 aria-disabled:bg-error-texto',
  // Sin acción (aria-disabled): sin subrayado y en gris (6:1), así no parece un enlace.
  enlace:
    'text-marino underline underline-offset-2 hover:text-indigo-osc disabled:text-suave aria-disabled:text-suave aria-disabled:no-underline',
} as const;

export function Boton({
  variante = 'principal',
  ocupado = false,
  textoOcupado,
  ancho = false,
  icono = false,
  grande = false,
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
      : `${grande ? 'min-h-[50px]' : 'min-h-11'} rounded-boton py-2 font-semibold ${
          icono ? 'min-w-11 px-3' : variante === 'suave' ? 'px-2.5' : 'px-4'
        }`;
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
  error: 'border-error-borde bg-error-fondo text-error-texto',
  exito: 'border-ok-borde bg-ok-fondo text-ok-texto',
  info: 'border-lila-texto bg-lila text-indigo-osc',
  advertencia: 'border-aviso-borde bg-aviso-fondo text-aviso-texto',
} as const;

/** Trazos de 24 × 24 del ícono de cada tono: el tono no se transmite solo con el color. */
const ICONOS: Record<keyof typeof TONOS, string> = {
  error: 'M12 8v5M12 16.5v.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  exito: 'M5 12.5l4.5 4.5L19 7.5',
  info: 'M12 11v6M12 7.5v.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  advertencia:
    'M12 9v4M12 16.5v.01M10.3 4.2 2.6 18a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z',
};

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
    <div className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-sm ${TONOS[tono]}`}>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="mt-px size-5 shrink-0"
      >
        <path d={ICONOS[tono]} />
      </svg>
      <div className="min-w-0 flex-1">
        {titulo ? (
          <p id={idTitulo} className="font-semibold">
            {titulo}
          </p>
        ) : null}
        <div className={titulo ? 'mt-1' : undefined}>{children}</div>
      </div>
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
      className={`rounded-tarjeta border border-filete bg-white p-5 shadow-tarjeta sm:px-9 sm:pt-9 sm:pb-8 ${className}`}
    >
      {children}
    </section>
  );
}
