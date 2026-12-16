'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import {
  BarraFiltros,
  ENLACE,
  Encabezado,
  ErrorCarga,
  FILA,
  Paginacion,
  SinDato,
  TD,
  TH,
  Tabla,
  valorDe,
} from '../../../componentes/tabla';
import { ENLACE_BOTON, EstadoImportacion } from '../../../componentes/importacion';
import { Selector } from '../../../componentes/ui';
import { segmento } from '../../../lib/api';
import { fechaHora, numero, type Pagina } from '../../../lib/catalogo';
import { useConsulta } from '../../../lib/datos';
import { consulta, hayFiltros, leerFiltros, leerPagina } from '../../../lib/filtros';
import {
  ESTADOS_IMPORTACION,
  type ImportacionFila,
  resumenCorto,
  TIPOS_IMPORTACION,
} from '../../../lib/importaciones';

const POR_PAGINA = 50;
const DEFINICION = {
  tipo: Object.keys(TIPOS_IMPORTACION),
  estado: Object.keys(ESTADOS_IMPORTACION),
} as const;

export default function PaginaImportaciones() {
  return (
    <Suspense
      fallback={
        <p role="status" className="text-suave">
          Cargando importaciones…
        </p>
      }
    >
      <Importaciones />
    </Suspense>
  );
}

function Importaciones() {
  const router = useRouter();
  const parametros = useSearchParams();
  const filtros = leerFiltros(parametros, DEFINICION);
  const pagina = leerPagina(parametros);
  const importaciones = useConsulta<Pagina<ImportacionFila>>(
    `importaciones${consulta({ ...filtros, pagina, porPagina: POR_PAGINA })}`,
  );
  const datos = importaciones.datos;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[28px] leading-tight font-bold text-indigo">Importaciones</h1>
          <p className="mt-1 max-w-prose text-suave">
            Cargue clientes, stock o los precios de una lista desde Excel. Antes de aplicar, se ve
            qué cambia fila por fila; nada cambia hasta que usted lo confirme. Esta lista no se
            actualiza sola: el avance de una importación se sigue en su página.
          </p>
        </div>
        <Link href="/importaciones/nueva" className={ENLACE_BOTON}>
          Nueva importación
        </Link>
      </div>

      <BarraFiltros
        nombre="importaciones"
        valores={filtros}
        hrefLimpiar="/importaciones"
        hayFiltros={hayFiltros(filtros)}
        alFiltrar={(valores) =>
          router.push(
            `/importaciones${consulta(
              Object.fromEntries(
                Object.keys(DEFINICION).map((clave) => [clave, valorDe(valores, clave)]),
              ),
            )}`,
          )
        }
      >
        <Selector
          etiqueta="Qué se importa"
          name="tipo"
          vacia="Todo"
          defaultValue={filtros.tipo}
          opciones={Object.entries(TIPOS_IMPORTACION)}
        />
        <Selector
          etiqueta="Estado"
          name="estado"
          vacia="Todos"
          defaultValue={filtros.estado}
          opciones={Object.entries(ESTADOS_IMPORTACION)}
        />
      </BarraFiltros>

      {importaciones.error ? (
        <ErrorCarga
          mensaje={importaciones.error}
          alReintentar={importaciones.recargar}
          desactualizado={datos !== null}
        />
      ) : null}
      <p role="status" className="text-sm text-suave">
        {importaciones.cargando
          ? 'Cargando importaciones…'
          : datos
            ? `${numero(datos.total)} ${datos.total === 1 ? 'importación' : 'importaciones'}.`
            : ''}
      </p>

      {datos ? (
        <>
          <Tabla titulo="Importaciones" ocupada={importaciones.cargando}>
            <Encabezado>
              <th scope="col" className={TH}>
                Subida
              </th>
              <th scope="col" className={TH}>
                Qué se importa
              </th>
              <th scope="col" className={TH}>
                Archivo
              </th>
              <th scope="col" className={TH}>
                Estado
              </th>
              <th scope="col" className={TH}>
                Resultado
              </th>
              <th scope="col" className={TH}>
                Subida por
              </th>
            </Encabezado>
            <tbody>
              {datos.filas.length === 0 ? (
                <tr>
                  <td colSpan={6} className={`${TD} py-6! text-center text-suave!`}>
                    {hayFiltros(filtros)
                      ? 'No hay importaciones con estos filtros.'
                      : 'Aún no hay importaciones.'}
                  </td>
                </tr>
              ) : null}
              {datos.filas.map((fila) => {
                const resumen = resumenCorto(fila.estado, fila.resumen, fila.cantidadErrores);
                return (
                  <tr key={fila.id} className={FILA}>
                    <th scope="row" className={`${TD} text-left font-normal whitespace-nowrap`}>
                      <Link
                        href={`/importaciones/${segmento(fila.id)}`}
                        className={`font-medium ${ENLACE}`}
                      >
                        {fechaHora(fila.createdAt)}
                        <span className="sr-only">
                          {`: ${TIPOS_IMPORTACION[fila.tipo].toLowerCase()}, ${fila.nombreOriginal}`}
                        </span>
                      </Link>
                    </th>
                    <td className={TD}>
                      {TIPOS_IMPORTACION[fila.tipo]}
                      {fila.lista ? (
                        <span className="block text-suave">
                          Lista {fila.lista.numero}: {fila.lista.nombre}
                        </span>
                      ) : null}
                    </td>
                    <td className={`${TD} break-all`}>{fila.nombreOriginal}</td>
                    <td className={TD}>
                      <EstadoImportacion estado={fila.estado} />
                    </td>
                    <td className={TD}>{resumen ?? <SinDato texto="Sin resultado aún" />}</td>
                    <td className={TD}>{fila.actor?.nombre ?? <SinDato texto="Sin dato" />}</td>
                  </tr>
                );
              })}
            </tbody>
          </Tabla>
          <Paginacion
            nombre="importaciones"
            pagina={pagina}
            porPagina={POR_PAGINA}
            total={datos.total}
            enPagina={datos.filas.length}
            hrefDe={(otra) => `/importaciones${consulta({ ...filtros, pagina: otra })}`}
          />
        </>
      ) : null}
    </div>
  );
}
