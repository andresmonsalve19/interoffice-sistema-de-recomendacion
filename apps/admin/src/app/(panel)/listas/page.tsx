'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Encabezado,
  ErrorCarga,
  Etiqueta,
  SinDato,
  TD,
  TH,
  TH_NUM,
  Tabla,
} from '../../../componentes/tabla';
import { AYUDA, FOCO } from '../../../componentes/ui';
import { type Lista, numero } from '../../../lib/catalogo';
import { useConsulta } from '../../../lib/datos';

/**
 * Listas de precios (diseño de PanelListas). El texto del acceso va adaptado a la entrada de hoy:
 * todo cliente entra con documento y contraseña, sin código al correo (ADR-036, context/12 B94).
 */
export default function PaginaListas() {
  const router = useRouter();
  const listas = useConsulta<{ filas: Lista[] }>('listas');
  return (
    <div className="flex flex-col gap-[18px]">
      <div>
        <h1 className="text-[28px] leading-tight font-bold text-indigo">Listas de precios</h1>
        <p className="mt-1.5 max-w-[72ch] text-suave">
          Cada cliente ve su lista al entrar con su documento y su contraseña. La lista por defecto
          la ven los clientes que se registran solos y los asignados a ella. Los precios son en
          pesos, sin IVA.
        </p>
      </div>
      {listas.error ? <ErrorCarga mensaje={listas.error} alReintentar={listas.recargar} /> : null}
      {!listas.datos ? (
        listas.error ? null : (
          <p role="status" className="text-suave">
            Cargando listas…
          </p>
        )
      ) : (
        <Tabla titulo="Listas de precios" anchoMinimo={760}>
          <Encabezado>
            <th scope="col" className={`${TH} w-[34%]`}>
              Lista
            </th>
            <th scope="col" className={`${TH} w-[16%]`}>
              Vigencia
            </th>
            <th scope="col" className={`${TH} w-[22%]`}>
              Acceso
            </th>
            <th scope="col" className={`${TH_NUM} w-[14%]`}>
              Precios
            </th>
            <th scope="col" className={`${TH_NUM} w-[14%]`}>
              Clientes
            </th>
          </Encabezado>
          <tbody>
            {listas.datos.filas.map((lista) => (
              <tr
                key={lista.id}
                // Toda la fila abre la lista con el ratón; con el teclado, el enlace de la primera celda.
                onClick={(evento) => {
                  if ((evento.target as HTMLElement).closest('a')) return;
                  // Ni al seleccionar texto ni con Ctrl, Cmd o Mayús (eso es del enlace).
                  if (evento.ctrlKey || evento.metaKey || evento.shiftKey || evento.button !== 0)
                    return;
                  if (window.getSelection()?.toString()) return;
                  router.push(`/listas/${lista.id}`);
                }}
                className="cursor-pointer border-b border-filete last:border-b-0 hover:bg-arena-hover"
              >
                <th scope="row" className={`${TD} text-left font-normal`}>
                  <Link
                    href={`/listas/${lista.id}`}
                    className={`inline-flex min-h-11 items-center rounded font-bold text-indigo underline underline-offset-3 hover:text-indigo-osc ${FOCO}`}
                  >
                    Lista {lista.numero} · {lista.nombre}
                  </Link>
                </th>
                <td className={TD}>{lista.vigencia ?? <SinDato texto="Sin vigencia" />}</td>
                <td className={TD}>
                  {lista.esDefault ? (
                    <Etiqueta tono="bien">Por defecto</Etiqueta>
                  ) : (
                    <Etiqueta tono="alerta">Clientes asignados</Etiqueta>
                  )}
                </td>
                <td className={`${TD} cifra text-right`}>{numero(lista.precios)}</td>
                <td className={`${TD} cifra text-right`}>{numero(lista.clientes)}</td>
              </tr>
            ))}
          </tbody>
        </Tabla>
      )}
      <p className={AYUDA}>
        Las listas 1 y 2 vienen con el sistema. Sus precios se cargan desde Excel en Importaciones,
        o se cambian uno a uno en el detalle de la lista o en la ficha del producto.
      </p>
    </div>
  );
}
