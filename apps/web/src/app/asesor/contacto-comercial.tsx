'use client';

import { HORARIO_COMERCIAL } from '@interoffice/shared';
import { type ReactNode, type Ref, useId } from 'react';
import {
  type ClienteContacto,
  ClienteDelContacto,
  EnlaceHablarCon,
  EnlaceLlamar,
} from '../../componentes/asesores';
import { FOCO } from '../../componentes/ui';
import { useAjustes } from '../../lib/ajustes';
import { ContactarAsesor } from './contactar-asesor';

/**
 * El contacto de comercial (Configuración, ADR-051): cada asesor con su WhatsApp y su llamada, sin
 * mostrar el número, el correo, el horario y la bodega. Va en dos lugares: la tarjeta de «Hablar con un asesor» en «Mi
 * cotización» y la vista «Contacto» del menú.
 */

const TRAZOS = {
  asesores:
    'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 5.8M18 14.2a6.5 6.5 0 0 1 3.5 5.8',
  // Un globo de mensaje: «Hablar con …» (WhatsApp).
  whatsapp: 'M4 20l1.3-4A8 8 0 1 1 8.5 19zM9 10.5h6M9 13.5h4',
  telefono:
    'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z',
  correo: 'M3 6h18v12H3zM3 7l9 6 9-6',
  horario: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  bodega:
    'M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21zM12 7.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
} as const;

function Trazo({ d, clase = 'size-5' }: { d: string; clase?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`${clase} shrink-0`}
    >
      <path d={d} />
    </svg>
  );
}

// Al menos 44 px de alto: se tocan con el dedo (WCAG 2.5.8 con holgura).
const ENLACE = `inline-flex min-h-11 items-center rounded-sm font-semibold text-marino underline decoration-1 underline-offset-[3px] hover:text-indigo hover:decoration-2 ${FOCO}`;
// «Hablar con …» es la acción principal de cada asesor; «Llamar», la segunda.
const HABLAR = `inline-flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-boton border border-accion bg-white px-3 py-1.5 font-semibold break-words text-accion-osc hover:bg-arena ${FOCO}`;
const LLAMAR = `inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-boton px-2.5 text-sm font-semibold text-marino underline-offset-[3px] hover:underline ${FOCO}`;

/** Una fila: el ícono, el rótulo y su contenido, alineados en dos columnas. */
function Fila({ icono, rotulo, children }: { icono: string; rotulo: string; children: ReactNode }) {
  return (
    // Dentro de un <dl>, cada grupo solo lleva <dt> y <dd>: el ícono va en el <dt> (axe).
    <div className="grid grid-cols-[1.25rem_1fr] gap-x-3 gap-y-0.5 py-3 first:pt-0 last:pb-0">
      <dt className="col-span-2 flex items-center gap-3 text-xs font-semibold tracking-wide text-suave uppercase">
        <span className="text-indigo">
          <Trazo d={icono} />
        </span>
        {rotulo}
      </dt>
      <dd className="col-start-2 min-w-0 text-[0.9375rem] text-tinta">{children}</dd>
    </div>
  );
}

export type { ClienteContacto };

function Asesores() {
  const { asesores } = useAjustes().contacto;
  return (
    <ul className="flex flex-col gap-2 pt-1.5">
      {asesores.map((asesor) => (
        <li key={asesor.telefono} className="flex items-center gap-1.5">
          <EnlaceHablarCon asesor={asesor} className={HABLAR}>
            <Trazo d={TRAZOS.whatsapp} />
          </EnlaceHablarCon>
          <EnlaceLlamar asesor={asesor} className={LLAMAR}>
            <Trazo d={TRAZOS.telefono} clase="size-4" />
          </EnlaceLlamar>
        </li>
      ))}
    </ul>
  );
}

function Correo() {
  const { correo } = useAjustes().contacto;
  return (
    <a className={`${ENLACE} break-all`} href={`mailto:${correo}`}>
      {correo}
    </a>
  );
}

function Horario() {
  return (
    <ul className="flex flex-col gap-0.5 pt-0.5 text-suave">
      {HORARIO_COMERCIAL.map((linea) => (
        <li key={linea}>{franjasSinCortes(linea)}</li>
      ))}
    </ul>
  );
}

/** Una franja como «1:00–5:30 p. m.»: la hora con su «a. m.» o su «p. m.». */
const FRANJA = /\d{1,2}:\d{2}(?: [ap]\. m\.)?–\d{1,2}:\d{2} (?:[ap]\. )?m\./g;

/** El texto literal del horario, con cada franja en un solo renglón (no parte «5:30 p. | m.»). */
function franjasSinCortes(linea: string): ReactNode[] {
  const partes: ReactNode[] = [];
  let desde = 0;
  for (const franja of linea.matchAll(FRANJA)) {
    partes.push(linea.slice(desde, franja.index));
    partes.push(
      <span key={franja.index} className="whitespace-nowrap">
        {franja[0]}
      </span>,
    );
    desde = franja.index + franja[0].length;
  }
  partes.push(linea.slice(desde));
  return partes;
}

/** Las filas del contacto; la bodega solo en la vista, donde hay espacio. */
function Datos({ bodega = false, cliente }: { bodega?: boolean; cliente: ClienteContacto | null }) {
  const { asesores, direccionBodega } = useAjustes().contacto;
  return (
    <ClienteDelContacto value={cliente}>
      <dl className="flex flex-col divide-y divide-filete">
        <Fila icono={TRAZOS.asesores} rotulo={asesores.length === 1 ? 'Asesor' : 'Asesores'}>
          <Asesores />
        </Fila>
        <Fila icono={TRAZOS.correo} rotulo="Correo">
          <Correo />
        </Fila>
        <Fila icono={TRAZOS.horario} rotulo="Horario">
          <Horario />
        </Fila>
        {bodega ? (
          <Fila icono={TRAZOS.bodega} rotulo="Bodega">
            <p className="pt-0.5">{direccionBodega}</p>
          </Fila>
        ) : null}
      </dl>
    </ClienteDelContacto>
  );
}

/**
 * «Hablar con un asesor» en «Mi cotización» (diseño AsesorChat): una tarjeta debajo del botón
 * que la abre y la cierra. No es un diálogo: no tapa el chat ni atrapa el foco, y tampoco mueve
 * la página al abrirse (el botón queda donde estaba, a la vista).
 */
export function TarjetaContacto({
  id,
  cliente,
  alSinSesion,
}: {
  id: string;
  cliente: ClienteContacto;
  alSinSesion: () => void;
}) {
  const titulo = useId();
  return (
    <section
      id={id}
      aria-labelledby={titulo}
      className="flex flex-col gap-3 rounded-tarjeta border border-filete bg-white p-4 text-tinta shadow-[4px_4px_0_rgb(0_53_122/0.12)]"
    >
      <h3 id={titulo} className="font-titulo text-base leading-snug font-bold text-indigo">
        Hablar con una persona del equipo comercial
      </h3>
      <ContactarAsesor ancho alSinSesion={alSinSesion} />
      <Datos cliente={cliente} />
    </section>
  );
}

/**
 * La vista «Contacto» del menú: el contacto de comercial en la columna del chat, sin tapar
 * nada. El título recibe el foco al llegar (lo pone quien cambia de vista).
 */
export function VistaContacto({
  refTitulo,
  cliente = null,
  alSinSesion,
}: {
  refTitulo: Ref<HTMLHeadingElement>;
  /** Sin sesión no hay cliente: solo se ven los datos de comercial. */
  cliente?: ClienteContacto | null;
  alSinSesion?: () => void;
}) {
  const titulo = useId();
  return (
    <section aria-labelledby={titulo} className="flex w-full max-w-[640px] flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h2
          id={titulo}
          ref={refTitulo}
          tabIndex={-1}
          className="font-titulo text-2xl font-bold text-indigo focus:outline-none"
        >
          Contacto
        </h2>
        <p className="text-base text-suave">
          ¿Prefiere hablar con una persona? El equipo comercial de Interoffice le atiende por
          llamada, WhatsApp o correo.
          {cliente ? ' También puede pedir que un asesor lo contacte.' : ''}
        </p>
      </header>
      {cliente && alSinSesion ? <ContactarAsesor ancho alSinSesion={alSinSesion} /> : null}
      <div className="rounded-tarjeta border border-filete bg-white p-5 shadow-[4px_4px_0_rgb(0_53_122/0.12)] sm:p-6">
        <Datos bodega cliente={cliente} />
      </div>
    </section>
  );
}
