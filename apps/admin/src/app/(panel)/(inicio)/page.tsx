'use client';

import Link from 'next/link';
import { FOCO, Tarjeta } from '../../../componentes/ui';
import { useSesion } from '../../../lib/sesion';

/** Lo que llega al panel en las siguientes tareas de la fase 4 (docs/01). */
const PROXIMAS = [
  'Categorías, imágenes y paquetes',
  'Proveedores y claves de IA',
  'Gasto de IA en vivo',
  'Conversaciones, cotizaciones y auditoría',
] as const;

const ATAJOS = [
  ['/productos', 'Productos', 'stock, estado y precios de cada lista'],
  ['/listas', 'Listas de precios', 'nombre, vigencia y precios'],
  ['/clientes', 'Clientes', 'documento, correo, lista y supresión de datos'],
  ['/importaciones', 'Importaciones', 'clientes, stock y precios desde Excel, con vista previa'],
] as const;

export default function Inicio() {
  const { nombre } = useSesion();
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold text-neutral-900">Hola, {nombre}</h1>
      <Tarjeta>
        <h2 className="text-lg font-semibold text-neutral-900">Catálogo y clientes</h2>
        <ul className="mt-3 flex flex-col gap-2">
          {ATAJOS.map(([ruta, nombre, texto]) => (
            <li key={ruta}>
              <Link
                href={ruta}
                className={`inline-flex min-h-11 items-center font-medium text-sky-800 underline underline-offset-2 ${FOCO}`}
              >
                {nombre}
              </Link>
              <span className="text-neutral-700">: {texto}</span>
            </li>
          ))}
        </ul>
      </Tarjeta>
      <Tarjeta>
        <h2 className="text-lg font-semibold text-neutral-900">En preparación</h2>
        <p className="mt-1 text-neutral-700">
          Estas secciones se agregan al panel en las próximas entregas:
        </p>
        <ul className="mt-3 list-disc pl-5 text-neutral-900">
          {PROXIMAS.map((seccion) => (
            <li key={seccion}>{seccion}</li>
          ))}
        </ul>
      </Tarjeta>
      <Tarjeta>
        <h2 className="text-lg font-semibold text-neutral-900">Su cuenta</h2>
        <p className="mt-1 text-neutral-700">
          Cambie su contraseña, genere códigos de recuperación nuevos o cierre la sesión en todos
          los equipos desde{' '}
          <Link href="/cuenta" className={`text-sky-800 underline underline-offset-2 ${FOCO}`}>
            Mi cuenta
          </Link>
          .
        </p>
      </Tarjeta>
    </div>
  );
}
