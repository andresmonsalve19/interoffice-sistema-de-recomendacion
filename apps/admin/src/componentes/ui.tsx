'use client';

import { type ComponentProps, type ReactNode, useEffect, useId, useRef } from 'react';

/**
 * Anillo de foco del diseño (3 px), en verde oscuro: 6,5:1 sobre el fondo claro (WCAG 2.4.7 y
 * 2.4.11). El diseño lo dibuja en #00A551, que sobre blanco no llega a 3:1.
 */
export const FOCO =
  'focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-accion-osc';

/** Etiqueta de un campo (diseño `.campo label`). */
export const ETIQUETA = 'text-sm font-semibold text-tinta';
/** Ayuda bajo un campo (diseño `.ayuda`). */
export const AYUDA = 'text-[13px] leading-normal text-suave';
/** Error bajo un campo. */
export const ERROR = 'text-[13px] leading-normal font-semibold text-error';
/** Caja de los campos (diseño `.campo input`): 46 px de alto, borde de 1,5 px y radio de 10. */
const CAJA =
  'min-h-[46px] w-full rounded-campo border-[1.5px] bg-white px-3 py-2.5 text-base leading-snug text-tinta placeholder:text-suave disabled:bg-arena-media';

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
  /** Texto centrado y en monoespaciada: para códigos (el de recuperación). */
  centrado?: boolean;
  /** El texto escrito, en el centro (la contraseña del diálogo «Confirme que es usted»). */
  textoCentrado?: boolean;
  /** Código de 6 dígitos en un solo campo (diseño de Mi cuenta): 200 px, 18 px y espaciado. */
  digitos?: boolean;
  /**
   * Dentro de una rejilla de columnas (`grid`): toma 4 filas de la rejilla (etiqueta, campo, ayuda
   * y error) con `subgrid`, así los campos de una misma fila quedan a la misma altura aunque una
   * etiqueta ocupe dos líneas.
   */
  enRejilla?: boolean;
  /**
   * Marca el campo como inválido sin escribir el error debajo: cuando quien lo usa pone los
   * textos aparte (el DV, en una columna angosta) y los liga con `aria-describedby`.
   */
  invalido?: boolean;
};

/** Campo con etiqueta visible, ayuda y error ligados con `aria-describedby`. */
export function Campo({
  etiqueta,
  ayuda,
  error,
  enmascarado = false,
  centrado = false,
  textoCentrado = false,
  digitos = false,
  invalido = false,
  enRejilla = false,
  'aria-describedby': describeAparte,
  ...props
}: PropsCampo) {
  const id = useId();
  const idAyuda = `${id}-ayuda`;
  const idError = `${id}-error`;
  // Una ayuda que va fuera del campo (debajo de dos campos en fila) se suma a la suya.
  const descrito = [ayuda ? idAyuda : null, describeAparte ?? null, error ? idError : null]
    .filter(Boolean)
    .join(' ');
  return (
    <div
      className={
        enRejilla ? 'row-span-4 grid grid-rows-subgrid gap-y-1.5' : 'flex flex-col gap-1.5'
      }
    >
      <label htmlFor={id} className={`${ETIQUETA} ${enRejilla ? 'self-end' : ''}`}>
        {etiqueta}
      </label>
      <input
        id={id}
        aria-invalid={error || invalido ? true : undefined}
        aria-describedby={descrito || undefined}
        className={`${CAJA} read-only:bg-arena-media ${
          // borde-campo sobre blanco: 3,8:1 (WCAG 1.4.11 pide 3:1 para el borde del campo).
          error || invalido ? 'border-error' : 'border-borde-campo'
        } ${enmascarado ? '[-webkit-text-security:disc]' : ''} ${
          centrado ? 'text-center font-mono tracking-[0.04em]' : textoCentrado ? 'text-center' : ''
        } ${digitos ? 'max-w-[200px] text-lg tracking-[.2em]' : ''} ${
          // Números (documento, DV, precios): cifras del mismo ancho, como `.cifra` del diseño.
          props.inputMode === 'numeric' ? 'tabular-nums' : ''
        } ${FOCO}`}
        {...props}
      />
      {ayuda ? (
        <p id={idAyuda} className={AYUDA}>
          {ayuda}
        </p>
      ) : null}
      {error ? (
        <p id={idError} className={ERROR}>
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
        <p id={idAyuda} className={AYUDA}>
          {ayuda}
        </p>
      ) : null}
      {error ? (
        <p id={idError} className={ERROR}>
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

const CONTROL = CAJA;
/** La caja del prompt (diseño `.prompt`), sin los tamaños de la caja común que la pisarían. */
const CAJA_CODIGO = CAJA.replace('min-h-[46px]', 'min-h-[260px]').replace(
  'text-base leading-snug',
  'font-mono text-sm leading-[1.6]',
);

type PropsSelector = Omit<ComponentProps<'select'>, 'id' | 'className' | 'children'> & {
  etiqueta: string;
  ayuda?: ReactNode;
  error?: string | null;
  /** Opciones `[valor, texto]`. */
  opciones: readonly (readonly [string, string])[];
  /** Primera opción con valor vacío, p. ej. «Todas». */
  vacia?: string;
};

/** Un enlace con forma de botón secundario (`.btn.sec` del diseño): «Importar desde Excel». */
export const ENLACE_SECUNDARIO = `inline-flex min-h-11 items-center justify-center rounded-boton border-[1.5px] border-indigo bg-white px-[18px] text-[15px] font-semibold whitespace-nowrap text-indigo hover:bg-lila ${FOCO}`;

/**
 * Lista desplegable con etiqueta visible. Por sí sola no cambia nada al elegir; en una
 * `BarraFiltros` en vivo, filtra la tabla (solo el contenido, no el lugar: WCAG 3.2.2).
 */
export function Selector({ etiqueta, ayuda, error, opciones, vacia, ...props }: PropsSelector) {
  const { id, props: aria, textos } = useDescripcion(ayuda, error);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={ETIQUETA}>
        {etiqueta}
      </label>
      <select
        id={id}
        {...aria}
        // Fijo (deshabilitado), sin flecha: no invita a abrirlo.
        className={`${CONTROL} disabled:appearance-none ${error ? 'border-error' : 'border-borde-campo'} ${FOCO}`}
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
  /** Diseño `.prompt`: letra monoespaciada de 14 px, interlineado 1,6 y 260 px de alto mínimo. */
  codigo?: boolean;
};

export function AreaTexto({
  etiqueta,
  ayuda,
  error,
  rows = 4,
  codigo = false,
  'aria-describedby': describeAparte,
  ...props
}: PropsAreaTexto) {
  const { id, props: aria, textos } = useDescripcion(ayuda, error);
  // Un texto que va fuera del campo (los problemas del editor de correos) se suma a los suyos.
  const descrito =
    [aria['aria-describedby'], describeAparte].filter(Boolean).join(' ') || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={ETIQUETA}>
        {etiqueta}
      </label>
      <textarea
        id={id}
        rows={rows}
        {...aria}
        aria-describedby={descrito}
        // `read-only:` solo aquí: un <select> siempre cumple :read-only y se vería apagado.
        className={`${codigo ? CAJA_CODIGO : CONTROL} resize-y read-only:bg-arena-media ${error ? 'border-error' : 'border-borde-campo'} ${FOCO}`}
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
      <div className="flex min-h-11 items-center gap-2.5">
        <input
          id={id}
          type="checkbox"
          {...aria}
          className={`size-5 accent-accion ${FOCO}`}
          {...props}
        />
        <label htmlFor={id} className="text-[15px] font-medium text-tinta">
          {etiqueta}
        </label>
      </div>
      {textos}
    </div>
  );
}

type PropsBoton = Omit<ComponentProps<'button'>, 'className'> & {
  /** Diseño: `.btn` (principal), `.btn.sec`, `.btn.peligro`, `.btn.suave` y enlace subrayado. */
  variante?: 'principal' | 'secundario' | 'peligro' | 'suave' | 'enlace';
  /** `chico`: 36 px de alto (diseño `.btn.chico`), para acciones dentro de una fila o tarjeta. */
  tamano?: 'normal' | 'chico';
  /**
   * Botón principal del ingreso: 50 px (Continuar, 15 px) o 52 px (Ingresar, 16 px), como en
   * el diseño.
   */
  alto?: 50 | 52;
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
    'bg-accion text-white shadow-boton hover:bg-accion-osc disabled:bg-suave disabled:shadow-none aria-disabled:bg-accion-osc',
  secundario:
    'border-[1.5px] border-indigo bg-white text-indigo hover:bg-lila disabled:border-filete disabled:text-suave aria-disabled:bg-lila',
  peligro:
    'bg-error text-white shadow-boton hover:bg-error-texto disabled:bg-error/60 aria-disabled:bg-error-texto',
  suave: 'bg-transparent text-indigo hover:bg-lila disabled:text-suave aria-disabled:bg-lila',
  enlace:
    'font-semibold text-marino underline underline-offset-3 hover:text-indigo-osc disabled:text-suave',
} as const;

export function Boton({
  variante = 'principal',
  ocupado = false,
  textoOcupado,
  ancho = false,
  tamano = 'normal',
  alto,
  disabled,
  children,
  type = 'button',
  onClick,
  ...props
}: PropsBoton) {
  const forma =
    variante === 'enlace'
      ? 'min-h-11 px-1 text-[15px]'
      : tamano === 'chico'
        ? `min-h-9 pointer-coarse:min-h-11 rounded-boton ${variante === 'suave' ? 'px-2.5' : 'px-3'} text-sm font-semibold leading-tight whitespace-nowrap`
        : `${alto === 52 ? 'min-h-[52px] text-base' : alto === 50 ? 'min-h-[50px] text-[15px]' : 'min-h-11 text-[15px]'} rounded-boton ${variante === 'suave' ? 'px-2.5' : 'px-[18px]'} font-semibold leading-tight whitespace-nowrap`;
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
      className={`${forma} ${VARIANTES[variante]} ${ancho ? 'w-full' : ''} inline-flex items-center justify-center gap-2 disabled:cursor-not-allowed ${ocupado ? 'cursor-progress' : 'aria-disabled:cursor-not-allowed'} ${FOCO}`}
      {...props}
    >
      {ocupado && textoOcupado ? textoOcupado : children}
    </button>
  );
}

/** Diseño `.aviso`: ámbar por defecto, `.ok` y `.er`; «info» usa el lila de las fichas neutras. */
const TONOS = {
  error: 'border-error-borde bg-error-fondo text-error-texto',
  exito: 'border-ok-borde bg-ok-fondo text-ok-texto',
  info: 'border-lila-texto bg-lila text-indigo-osc',
  advertencia: 'border-aviso-borde bg-aviso-fondo text-aviso-texto',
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
    <div className={`rounded-xl border px-4 py-3.5 text-[15px] leading-normal ${TONOS[tono]}`}>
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
    // Vacía no ocupa lugar: en una columna con `gap`, un hueco de más arriba o abajo. Sigue montada
    // (las regiones vivas tienen que existir antes del mensaje para que se anuncie).
    <div id={id} className={mensaje ? undefined : 'absolute'}>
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
      className={`rounded-tarjeta border border-filete bg-white p-4 sm:px-[22px] sm:py-5 ${className}`}
    >
      {children}
    </section>
  );
}

/** Un par término–valor de una ficha, dentro de un `<dl>`. */
export function Dato({ termino, children }: { termino: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-[13px] font-semibold text-suave">{termino}</dt>
      <dd className="mt-0.5 text-tinta">{children}</dd>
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
