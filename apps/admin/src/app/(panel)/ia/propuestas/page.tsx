'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import {
  BarraFiltros,
  ENLACE_SUELTO,
  Encabezado,
  ErrorCarga,
  Etiqueta,
  FILA,
  Paginacion,
  SinDato,
  TD,
  TH,
  TH_NUM,
  Tabla,
  valorDe,
} from '../../../../componentes/tabla';
import { Selector } from '../../../../componentes/ui';
import { fechaHora, numero } from '../../../../lib/catalogo';
import { useConsulta } from '../../../../lib/datos';
import { consulta, hayFiltros, leerFiltros, leerPagina } from '../../../../lib/filtros';
import {
  AGENTE,
  ESTADOS_PROPUESTA,
  type ListadoPropuestas,
  NOMBRE_ESTADO_PROPUESTA,
  NOMBRE_TIPO_PROPUESTA,
  TONO_ESTADO_PROPUESTA,
  textoDelta,
} from '../../../../lib/ia';

const DEFINICION = { estado: ESTADOS_PROPUESTA } as const;

export default function PaginaPropuestas() {
  return (
    <Suspense fallback={<p className="text-suave">Cargando propuestas…</p>}>
      <Propuestas />
    </Suspense>
  );
}

function Propuestas() {
  const router = useRouter();
  const parametros = useSearchParams();
  const filtros = leerFiltros(parametros, DEFINICION);
  const pagina = leerPagina(parametros);
  const propuestas = useConsulta<ListadoPropuestas>(
    `ia/propuestas${consulta({ ...filtros, pagina })}`,
  );
  const datos = propuestas.datos;

  return (
    <div className="flex flex-col gap-6">
      <Link href="/ia" className={`self-start text-sm ${ENLACE_SUELTO}`}>
        Volver a inteligencia artificial
      </Link>
      <div>
        <h1 className="text-[28px] leading-tight font-bold text-indigo">
          Propuestas del optimizador
        </h1>
        <p className="mt-1 max-w-3xl text-suave">
          Cambios pequeños al prompt de un agente que el optimizador midió con el set dorado y que
          mejoraron frente al prompt activo. Ninguno se publica sin que un admin lo apruebe; después
          se puede volver a la versión anterior desde la página del agente.
        </p>
      </div>

      <BarraFiltros
        nombre="propuestas"
        valores={filtros}
        hrefLimpiar="/ia/propuestas"
        hayFiltros={hayFiltros(filtros)}
        alFiltrar={(valores) =>
          router.push(`/ia/propuestas${consulta({ estado: valorDe(valores, 'estado') })}`)
        }
      >
        <Selector
          etiqueta="Estado"
          name="estado"
          vacia="Todos"
          defaultValue={filtros.estado}
          opciones={ESTADOS_PROPUESTA.map((e) => [e, NOMBRE_ESTADO_PROPUESTA[e]])}
        />
      </BarraFiltros>

      {propuestas.error ? (
        <ErrorCarga
          mensaje={propuestas.error}
          alReintentar={propuestas.recargar}
          desactualizado={datos !== null}
        />
      ) : null}

      <p role="status" className="text-sm text-suave">
        {propuestas.cargando
          ? 'Cargando propuestas…'
          : datos
            ? `${numero(datos.total)} ${datos.total === 1 ? 'propuesta' : 'propuestas'}; ${numero(
                datos.pendientes,
              )} ${datos.pendientes === 1 ? 'pendiente' : 'pendientes'} de revisar en total.${
                propuestas.error ? ' No se pudo actualizar; se muestran los datos anteriores.' : ''
              }`
            : ''}
      </p>

      {datos ? (
        <>
          <Tabla titulo="Propuestas" ocupada={propuestas.cargando}>
            <Encabezado>
              <th scope="col" className={TH}>
                Creada
              </th>
              <th scope="col" className={TH}>
                Agente
              </th>
              <th scope="col" className={TH}>
                Tipo
              </th>
              <th scope="col" className={TH}>
                Estado
              </th>
              <th scope="col" className={TH_NUM}>
                Cambio de puntaje
              </th>
              <th scope="col" className={TH}>
                Versiones
              </th>
              <th scope="col" className={TH}>
                <span className="sr-only">Acciones</span>
              </th>
            </Encabezado>
            <tbody>
              {datos.filas.length === 0 ? (
                <tr>
                  <td colSpan={7} className={`${TD} py-6! text-center text-suave!`}>
                    {hayFiltros(filtros)
                      ? 'No hay propuestas con este filtro.'
                      : 'El optimizador aún no ha dejado propuestas.'}
                  </td>
                </tr>
              ) : null}
              {datos.filas.map((fila) => (
                <tr key={fila.id} className={FILA}>
                  <th scope="row" className={`${TD} text-left font-normal whitespace-nowrap`}>
                    {fechaHora(fila.createdAt)}
                  </th>
                  <td className={TD}>
                    {fila.agente ? AGENTE[fila.agente].nombre : <SinDato texto="Sin agente" />}
                  </td>
                  <td className={TD}>{NOMBRE_TIPO_PROPUESTA[fila.tipo]}</td>
                  <td className={TD}>
                    <Etiqueta tono={TONO_ESTADO_PROPUESTA[fila.estado]}>
                      {NOMBRE_ESTADO_PROPUESTA[fila.estado]}
                    </Etiqueta>
                    {fila.revisadoAt ? (
                      <span className="mt-1 block text-xs text-suave">
                        Revisada el {fechaHora(fila.revisadoAt)}
                      </span>
                    ) : null}
                  </td>
                  <td className={`${TD} text-right whitespace-nowrap tabular-nums`}>
                    {textoDelta(fila.deltaPuntaje)}
                  </td>
                  <td className={`${TD} whitespace-nowrap`}>
                    {fila.version !== null ? (
                      fila.versionBase !== null ? (
                        <>
                          <span aria-hidden="true">
                            {fila.versionBase} → {fila.version}
                          </span>
                          <span className="sr-only">
                            de la versión {fila.versionBase} a la {fila.version}
                          </span>
                        </>
                      ) : (
                        fila.version
                      )
                    ) : (
                      <SinDato texto="Sin versión" />
                    )}
                  </td>
                  <td className={`${TD} whitespace-nowrap`}>
                    <Link href={`/ia/propuestas/${fila.id}`} className={ENLACE_SUELTO}>
                      {fila.estado === 'PENDIENTE' ? 'Revisar' : 'Ver'}
                      <span className="sr-only"> la propuesta del {fechaHora(fila.createdAt)}</span>
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </Tabla>
          <Paginacion
            nombre="propuestas"
            pagina={pagina}
            porPagina={datos.porPagina}
            total={datos.total}
            enPagina={datos.filas.length}
            hrefDe={(p) => `/ia/propuestas${consulta({ ...filtros, pagina: p })}`}
          />
        </>
      ) : null}
    </div>
  );
}
