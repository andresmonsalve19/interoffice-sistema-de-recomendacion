'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { esProveedor, NOMBRE_PROVEEDOR } from '../lib/ia';
import { ENLACE } from './tabla';
import { Aviso, FOCO } from './ui';

/** Las pestañas de «Inteligencia artificial» (diseño PanelIA `.tabs`), cada una con su dirección. */
export const PESTANAS_IA = [
  { ruta: '/ia', nombre: 'Agentes' },
  { ruta: '/ia/claves', nombre: 'Claves' },
  { ruta: '/ia/precios', nombre: 'Precios de los modelos' },
  { ruta: '/ia/casos', nombre: 'Casos exitosos' },
] as const;

export type RutaPestanaIA = (typeof PESTANAS_IA)[number]['ruta'];

/**
 * Título, explicación y pestañas de «Inteligencia artificial». Las pestañas son enlaces (cada una
 * tiene su dirección, sus filtros y el botón Atrás del navegador); la actual lleva
 * `aria-current="page"`.
 */
export function CabeceraIA({ actual, children }: { actual: RutaPestanaIA; children?: ReactNode }) {
  return (
    <>
      <div>
        <h1 className="text-[28px] leading-tight font-bold text-indigo">Inteligencia artificial</h1>
        <p className="mt-1.5 max-w-[76ch] text-suave">
          Las claves de los proveedores, el modelo de cada agente y sus prompts. Las claves se
          guardan cifradas: después de guardarlas solo se ven sus últimos 4 caracteres.
        </p>
      </div>
      <nav aria-label="Secciones de la IA">
        <ul className="flex flex-wrap gap-1 border-b-2 border-filete">
          {PESTANAS_IA.map((pestana) => {
            const esta = pestana.ruta === actual;
            return (
              <li key={pestana.ruta} className="-mb-0.5 flex">
                <Link
                  href={pestana.ruta}
                  aria-current={esta ? 'page' : undefined}
                  className={`inline-flex min-h-11 items-center border-b-[3px] px-[18px] py-3 font-semibold focus-visible:rounded-md focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-indigo ${
                    esta
                      ? 'border-indigo text-indigo'
                      : 'border-transparent text-suave hover:text-indigo'
                  }`}
                >
                  {pestana.nombre}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {children}
    </>
  );
}

/** Diseño `.sec-c`: sección blanca con borde, 14 px de radio y 14 px entre sus partes. */
export function SeccionIA({
  titulo,
  idTitulo,
  accion,
  ayuda,
  tituloEnfocable = false,
  children,
}: {
  titulo: ReactNode;
  idTitulo: string;
  /** El foco puede ir al título (cuando lo que tenía el foco desaparece). */
  tituloEnfocable?: boolean;
  /** Botón o enlace a la derecha del título («Registrar un precio», «Nuevo caso»). */
  accion?: ReactNode;
  ayuda?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={idTitulo}
      className="flex min-w-0 flex-col gap-3.5 rounded-tarjeta border border-filete bg-white p-4 sm:px-[22px] sm:py-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          id={idTitulo}
          tabIndex={tituloEnfocable ? -1 : undefined}
          className={`rounded-sm text-[19px] leading-snug font-bold text-tinta ${FOCO}`}
        >
          {titulo}
        </h2>
        {accion}
      </div>
      {ayuda ? <p className="text-[13px] leading-normal text-suave">{ayuda}</p> : null}
      {children}
    </section>
  );
}

/**
 * Aviso de los modelos en uso sin precio (Gasto de la IA e Inicio): sus llamadas se guardan con
 * costo 0, así que lo calculado, la proyección y el tope no las cuentan hasta registrar el precio.
 */
export function AvisoSinPrecio({ modelos }: { modelos: { proveedor: string; modelo: string }[] }) {
  if (modelos.length === 0) return null;
  const uno = modelos.length === 1;
  return (
    <Aviso
      tono="advertencia"
      titulo={
        uno
          ? 'Un modelo en uso no tiene precio'
          : `${modelos.length} modelos en uso no tienen precio`
      }
    >
      <p>
        Sus llamadas se guardan con costo 0: el gasto calculado, la proyección y el tope no las
        cuentan. Lo que cobró el proveedor de verdad sale en «Cobrado por los proveedores».{' '}
        <Link href="/ia/precios" className={ENLACE}>
          Registrar {uno ? 'su precio' : 'sus precios'}
        </Link>
      </p>
      <ul className="mt-2 list-disc pl-5">
        {modelos.map((m) => (
          <li key={`${m.proveedor}|${m.modelo}`}>
            <span className="font-mono font-medium break-all">{m.modelo}</span> (
            {esProveedor(m.proveedor) ? NOMBRE_PROVEEDOR[m.proveedor] : m.proveedor})
          </li>
        ))}
      </ul>
    </Aviso>
  );
}
