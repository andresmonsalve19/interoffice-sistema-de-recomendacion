'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode, useRef, useState } from 'react';
import { mensajeDe } from '../lib/api';
import { useSesion } from '../lib/sesion';
import { Boton, FOCO, RegionMensaje } from './ui';

/** Secciones del panel, en el orden de la navegación. */
export const SECCIONES = [
  { ruta: '/', nombre: 'Inicio' },
  { ruta: '/productos', nombre: 'Productos' },
  { ruta: '/listas', nombre: 'Listas de precios' },
  { ruta: '/clientes', nombre: 'Clientes' },
  { ruta: '/importaciones', nombre: 'Importaciones' },
  { ruta: '/ia', nombre: 'Inteligencia artificial' },
  { ruta: '/conversaciones', nombre: 'Conversaciones' },
  { ruta: '/cotizaciones', nombre: 'Cotizaciones' },
  { ruta: '/retroalimentacion', nombre: 'Retroalimentación' },
  { ruta: '/auditoria', nombre: 'Auditoría' },
  { ruta: '/cuenta', nombre: 'Mi cuenta' },
] as const;

export function esSeccionActual(rutaActual: string, ruta: string): boolean {
  return ruta === '/'
    ? rutaActual === '/'
    : rutaActual === ruta || rutaActual.startsWith(`${ruta}/`);
}

/** Encabezado, navegación y contenido del panel, con enlace para saltar al contenido. */
export function MarcoPanel({ children }: { children: ReactNode }) {
  const { nombre, salir } = useSesion();
  const rutaActual = usePathname();
  const [saliendo, setSaliendo] = useState(false);
  const saliendoRef = useRef(false);
  const [errorSalida, setErrorSalida] = useState<string | null>(null);

  async function alSalir() {
    if (saliendoRef.current) return;
    saliendoRef.current = true;
    setSaliendo(true);
    setErrorSalida(null);
    try {
      await salir();
    } catch (error) {
      // Sigue adentro: lo dice y deja volver a intentar.
      setErrorSalida(mensajeDe(error));
      saliendoRef.current = false;
      setSaliendo(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#contenido"
        className={`sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-white focus:px-4 focus:py-2 focus:text-neutral-900 focus:shadow ${FOCO}`}
      >
        Saltar al contenido
      </a>
      <header className="border-b border-neutral-300 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3">
          <p className="text-base font-semibold text-neutral-900">
            Interoffice <span className="font-normal text-neutral-700">· Panel</span>
          </p>
          <div className="flex items-center gap-3">
            <p className="text-sm text-neutral-700">
              <span className="sr-only">Sesión de </span>
              {nombre}
            </p>
            <Boton
              variante="secundario"
              ocupado={saliendo}
              textoOcupado="Saliendo…"
              onClick={() => void alSalir()}
            >
              Salir
            </Boton>
          </div>
        </div>
        <nav aria-label="Secciones del panel" className="mx-auto max-w-6xl px-4">
          <ul className="-mb-px flex flex-wrap gap-x-1">
            {SECCIONES.map((seccion) => {
              const actual = esSeccionActual(rutaActual, seccion.ruta);
              return (
                <li key={seccion.ruta}>
                  <Link
                    href={seccion.ruta}
                    aria-current={actual ? 'page' : undefined}
                    className={`inline-flex min-h-11 items-center border-b-2 px-3 text-sm font-medium whitespace-nowrap ${
                      actual
                        ? 'border-neutral-900 text-neutral-900'
                        : 'border-transparent text-neutral-700 hover:border-neutral-400 hover:text-neutral-900'
                    } ${FOCO}`}
                  >
                    {seccion.nombre}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="mx-auto max-w-6xl px-4">
          <RegionMensaje mensaje={errorSalida} />
        </div>
      </header>
      <main
        id="contenido"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 outline-none"
      >
        {children}
      </main>
    </div>
  );
}
