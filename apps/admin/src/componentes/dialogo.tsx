'use client';

import { type FormEvent, type ReactNode, useEffect, useId, useRef } from 'react';
import { FOCO } from './ui';

/** Íconos del círculo del encabezado (diseño `.modal-ico`), los mismos trazos del diseño. */
const ICONOS = {
  agregar: <path d="M12 5v14M5 12h14" />,
  alerta: (
    <>
      <path d="M12 3.5L22 20H2L12 3.5z" />
      <path d="M12 10v4.5" />
      <path d="M12 17.5h.01" />
    </>
  ),
  editar: (
    <>
      <path d="M4 20h4L19 9l-4-4L4 16v4z" />
      <path d="M13.5 6.5l4 4" />
    </>
  ),
  /** Llave: guardar la clave de un proveedor de IA. */
  llave: (
    <>
      <circle cx="8" cy="15" r="4" />
      <path d="M11 12l9-9M17 6l3 3M15 8l2 2" />
    </>
  ),
  /** Persona: «Editar mis datos». */
  persona: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
    </>
  ),
  /** Celular: «Cambiar de app autenticadora». */
  celular: (
    <>
      <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
      <path d="M11 18h2" />
    </>
  ),
  /** Sobre: «Editar el correo» (Configuración). */
  correo: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3.5 6.5l8.5 6.5 8.5-6.5" />
    </>
  ),
  /** Flecha que vuelve: «¿Volver al texto original?». */
  restaurar: (
    <>
      <path d="M3 12a9 9 0 1 0 3-6.7" />
      <path d="M3 4v5h5" />
    </>
  ),
  /** Escudo con visto: «¿Aplicar la importación?». */
  escudo: (
    <>
      <path d="M12 3l8 3v6c0 4.8-3.4 8-8 9-4.6-1-8-4.2-8-9V6l8-3z" />
      <path d="M9 12l2 2 4-4" />
    </>
  ),
} as const;

export type IconoDialogo = keyof typeof ICONOS;

/** Diseño `.modal-ico`: círculo de 52 px, lila (`ind`) o rojo claro (`peligro`). */
function Icono({ icono, peligro }: { icono: IconoDialogo; peligro: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`grid size-[52px] flex-none place-items-center rounded-full ${
        peligro ? 'bg-error-fondo text-error' : 'bg-lila text-indigo'
      }`}
    >
      <svg
        width="26"
        height="26"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={icono === 'agregar' ? 2.2 : 2.1}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {ICONOS[icono]}
      </svg>
    </span>
  );
}

const ANCHOS = {
  normal: 'max-w-[640px]',
  ancho: 'max-w-[820px]',
  // El editor de un correo: el texto y la vista previa lado a lado (diseño `.modal.ancho`).
  editor: 'max-w-[1040px]',
  chico: 'max-w-[480px]',
};

interface Props {
  abierto: boolean;
  /** Escape, la «X», «Cancelar» o un clic en el fondo. No se llama mientras está `ocupado`. */
  alCerrar: () => void;
  titulo: string;
  /** Bajo el título (diseño `.modal-cab p`); en el chico, el texto de la pregunta. */
  descripcion?: ReactNode;
  icono: IconoDialogo;
  /** Ícono rojo y `alertdialog`: una acción que no se deshace o no se puede hacer. */
  peligro?: boolean;
  /**
   * `normal` (640 px) y `ancho` (820 px) llevan cabecera, cuerpo y pie fijos (`.modal`); `chico`
   * (480 px) es la pregunta corta, sin cabecera ni pie separados (`.modal.chico`).
   */
  tamano?: 'normal' | 'ancho' | 'editor' | 'chico';
  /** Si se da, el diálogo es un formulario y el botón `submit` del pie lo envía. */
  alEnviar?: (evento: FormEvent<HTMLFormElement>) => void;
  /** Mientras se envía: Escape y el fondo no lo cierran. */
  ocupado?: boolean;
  /** Botones: a la derecha, la acción principal de último. */
  pie: ReactNode;
  /**
   * Al abrir, el foco va al título y no al primer campo: para un contenido largo que se lee antes
   * de llenar (una guía paso a paso). En el celular se ve el comienzo y no se abre el teclado.
   */
  enfocarTitulo?: boolean;
  children?: ReactNode;
}

/**
 * Diálogo del diseño (`.modal-capa` + `.modal`) sobre `<dialog>` con `showModal()`: el navegador
 * encierra el foco, deja inerte lo de atrás y lo cierra con Escape. Al abrir, el foco va al
 * primer campo o, en el chico, al primer botón (la opción segura); al cerrar vuelve a lo que lo
 * abrió (lo hace el navegador).
 */
export function Dialogo({
  abierto,
  alCerrar,
  titulo,
  descripcion,
  icono,
  peligro = false,
  tamano = 'normal',
  alEnviar,
  ocupado = false,
  pie,
  enfocarTitulo = false,
  children,
}: Props) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const id = useId();
  const ocupadoRef = useRef(ocupado);
  const abiertoRef = useRef(abierto);
  const cerrarRef = useRef(alCerrar);
  // Dónde empezó el clic: soltar sobre el fondo tras seleccionar texto en un campo no cierra.
  const empezoEnFondo = useRef(false);
  useEffect(() => {
    ocupadoRef.current = ocupado;
    abiertoRef.current = abierto;
    cerrarRef.current = alCerrar;
  });

  useEffect(() => {
    const elemento = dialogo.current;
    if (!elemento) return;
    if (abierto && !elemento.open) {
      elemento.showModal();
      if (enfocarTitulo) {
        elemento.querySelector<HTMLElement>(`[id="${id}-titulo"]`)?.focus();
        return;
      }
      // El navegador enfocaría la «X». El grande, o el chico con campos (un formulario), enfoca su
      // primer campo; si no hay campos, su primer botón (la opción segura: «Cancelar» va primero).
      const campo = elemento.querySelector<HTMLElement>(
        tamano === 'chico'
          ? 'form :is(input:not([type=hidden]),select,textarea)'
          : '[data-cuerpo] :is(input:not([type=hidden]),select,textarea)',
      );
      (campo ?? elemento.querySelector<HTMLElement>('[data-pie] button'))?.focus();
    } else if (!abierto && elemento.open) {
      elemento.close();
    }
  }, [abierto, tamano, enfocarTitulo, id]);

  function cerrar() {
    if (!ocupadoRef.current) cerrarRef.current();
  }

  const chico = tamano === 'chico';
  const contenido = chico ? (
    <div className="flex flex-col gap-3 px-[26px] pt-7 pb-[22px]">
      <Icono icono={icono} peligro={peligro} />
      <h2
        id={`${id}-titulo`}
        className="mt-1 font-titulo text-xl leading-[1.3] font-bold text-tinta"
      >
        {titulo}
      </h2>
      {descripcion ? (
        <div id={`${id}-descripcion`} className="text-[13px] leading-normal text-suave">
          {descripcion}
        </div>
      ) : null}
      {children}
      <div data-pie className="mt-2 flex flex-wrap justify-end gap-2">
        {pie}
      </div>
    </div>
  ) : (
    <>
      <div className="sticky top-0 z-[1] flex items-start max-[640px]:static [@media(max-height:500px)]:static gap-3.5 rounded-t-dialogo border-b border-arena bg-white px-6 pt-[22px] pb-4">
        <Icono icono={icono} peligro={peligro} />
        <div className="min-w-0">
          <h2
            id={`${id}-titulo`}
            tabIndex={enfocarTitulo ? -1 : undefined}
            className={`font-titulo text-[21px] leading-tight font-bold text-indigo ${enfocarTitulo ? `rounded-sm ${FOCO}` : ''}`}
          >
            {titulo}
          </h2>
          {descripcion ? (
            <div id={`${id}-descripcion`} className="mt-1 text-sm text-suave">
              {descripcion}
            </div>
          ) : null}
        </div>
        <button
          type="button"
          aria-label="Cerrar"
          onClick={cerrar}
          className={`ml-auto grid size-11 flex-none place-items-center rounded-full text-suave hover:bg-arena-media hover:text-tinta ${FOCO}`}
        >
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
      <div data-cuerpo className="flex flex-col gap-3.5 px-6 py-5">
        {children}
      </div>
      <div
        data-pie
        className="sticky bottom-0 flex flex-wrap justify-end max-[640px]:static [@media(max-height:500px)]:static gap-2.5 rounded-b-dialogo border-t border-arena bg-sol px-6 pt-4 pb-5"
      >
        {pie}
      </div>
    </>
  );

  return (
    <dialog
      ref={dialogo}
      role={peligro ? 'alertdialog' : undefined}
      aria-labelledby={`${id}-titulo`}
      aria-describedby={descripcion ? `${id}-descripcion` : undefined}
      onCancel={(evento) => {
        evento.preventDefault();
        cerrar();
      }}
      onClose={(evento) => {
        if (!abiertoRef.current) return;
        // El navegador puede cerrarlo a la fuerza (un segundo Esc). Mientras guarda, se queda
        // abierto: si no, el estado diría «abierto» con el diálogo cerrado.
        if (ocupadoRef.current) {
          evento.currentTarget.showModal();
          return;
        }
        // Si el navegador lo cerró por su cuenta, quien lo abrió debe enterarse.
        cerrarRef.current();
      }}
      onPointerDown={(evento) => {
        empezoEnFondo.current = evento.target === evento.currentTarget;
      }}
      onClick={(evento) => {
        // Un clic en el fondo (fuera de la caja) cierra, como `.modal-capa` en el diseño, solo si
        // también empezó en el fondo.
        if (evento.target === evento.currentTarget && empezoEnFondo.current) cerrar();
        empezoEnFondo.current = false;
      }}
      // El campo enfocado no queda bajo la cabecera ni el pie fijos (WCAG 2.4.11). En el celular
      // (angosto o bajo) no son fijos: la cabecera de dos o tres líneas taparía el campo.
      className={`m-auto scroll-pt-28 scroll-pb-24 max-[640px]:scroll-p-0 [@media(max-height:500px)]:scroll-p-0 max-h-[calc(100dvh-64px)] w-[calc(100%-2.5rem)] ${ANCHOS[tamano]} animate-[m-caja_.22s_cubic-bezier(.2,.8,.2,1)] overflow-y-auto rounded-dialogo border-0 bg-white p-0 text-left text-tinta shadow-dialogo backdrop:animate-[m-fondo_.18s_ease-out] backdrop:bg-tinta/48 backdrop:backdrop-blur-[3px] motion-reduce:animate-none motion-reduce:backdrop:animate-none`}
    >
      {alEnviar ? (
        <form method="post" noValidate onSubmit={alEnviar}>
          {contenido}
        </form>
      ) : (
        contenido
      )}
    </dialog>
  );
}
