'use client';

import Link from 'next/link';
import { FOCO, Tarjeta } from '../../../componentes/ui';
import { useSesion } from '../../../lib/sesion';

/** Lo que aún no tiene pantalla en el panel (la API ya lo ofrece). */
const PROXIMAS = ['Categorías, imágenes y paquetes'] as const;

const ATAJOS = [
  ['/productos', 'Productos', 'stock, estado y precios de cada lista'],
  ['/listas', 'Listas de precios', 'nombre, vigencia y precios'],
  ['/clientes', 'Clientes', 'documento, correo, lista y supresión de datos'],
  ['/importaciones', 'Importaciones', 'clientes, stock y precios desde Excel, con vista previa'],
] as const;

const ATAJOS_SEGUIMIENTO = [
  ['/ia', 'Inteligencia artificial', 'claves, modelos, prompts y gasto en vivo'],
  ['/conversaciones', 'Conversaciones', 'lo que hablaron los clientes con el asesor'],
  ['/cotizaciones', 'Cotizaciones', 'las generadas, con sus ítems y a quién se enviaron'],
  ['/retroalimentacion', 'Retroalimentación', 'las calificaciones «Útil» y «No útil»'],
  ['/auditoria', 'Auditoría', 'quién cambió qué y cuándo'],
  [
    '/configuracion',
    'Configuración',
    'el correo de comercial que recibe copia de las cotizaciones',
  ],
] as const;

export default function Inicio() {
  const { nombre } = useSesion();
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-[28px] leading-tight font-bold text-indigo">Hola, {nombre}</h1>
      <Tarjeta>
        <h2 className="text-[19px] leading-snug font-bold text-tinta">Catálogo y clientes</h2>
        <Atajos atajos={ATAJOS} />
      </Tarjeta>
      <Tarjeta>
        <h2 className="text-[19px] leading-snug font-bold text-tinta">IA y seguimiento</h2>
        <Atajos atajos={ATAJOS_SEGUIMIENTO} />
      </Tarjeta>
      <Tarjeta>
        <h2 className="text-[19px] leading-snug font-bold text-tinta">En preparación</h2>
        <p className="mt-1 text-suave">
          Estas secciones se agregan al panel en las próximas entregas:
        </p>
        <ul className="mt-3 list-disc pl-5 text-tinta">
          {PROXIMAS.map((seccion) => (
            <li key={seccion}>{seccion}</li>
          ))}
        </ul>
      </Tarjeta>
      <Tarjeta>
        <h2 className="text-[19px] leading-snug font-bold text-tinta">Su cuenta</h2>
        <p className="mt-1 text-suave">
          Cambie su contraseña, genere códigos de recuperación nuevos o cierre la sesión en todos
          los equipos desde{' '}
          <Link href="/cuenta" className={`text-marino underline underline-offset-2 ${FOCO}`}>
            Mi cuenta
          </Link>
          .
        </p>
      </Tarjeta>
    </div>
  );
}

function Atajos({ atajos }: { atajos: readonly (readonly [string, string, string])[] }) {
  return (
    <ul className="mt-3 flex flex-col gap-2">
      {atajos.map(([ruta, nombre, texto]) => (
        <li key={ruta}>
          <Link
            href={ruta}
            className={`inline-flex min-h-11 items-center font-medium text-marino underline underline-offset-2 ${FOCO}`}
          >
            {nombre}
          </Link>
          <span className="text-suave">: {texto}</span>
        </li>
      ))}
    </ul>
  );
}
