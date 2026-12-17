'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import {
  BarraFiltros,
  Encabezado,
  ErrorCarga,
  Etiqueta,
  FILA,
  Paginacion,
  SinDato,
  TD,
  TH,
  Tabla,
  valorDe,
} from '../../../../componentes/tabla';
import { FOCO, Selector } from '../../../../componentes/ui';
import { fechaCorta, fechaHora, numero } from '../../../../lib/catalogo';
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

/** Diseño `.boton-fila`: la fecha abre la propuesta. */
const ENLACE_FILA = `inline-flex min-h-11 items-center rounded-sm font-bold text-indigo underline underline-offset-3 tabular-nums ${FOCO}`;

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
    <div className="flex flex-col gap-[18px]">
      <div>
        <h1 className="text-[28px] leading-tight font-bold text-indigo">
          Propuestas del optimizador
        </h1>
        <p className="mt-1.5 max-w-[74ch] text-suave">
          El optimizador propone cambios pequeños al prompt de un agente y los mide con el set
          dorado contra el prompt activo. Solo llegan aquí las que mejoran. Nada se publica hasta
          que usted lo apruebe.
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
          <Tabla titulo="Propuestas" ocupada={propuestas.cargando} anchoMinimo={880}>
            <Encabezado>
              <th scope="col" className={`${TH} w-[14%]`}>
                Creada
              </th>
              <th scope="col" className={`${TH} w-[18%]`}>
                Agente
              </th>
              <th scope="col" className={`${TH} w-[18%]`}>
                Tipo
              </th>
              <th scope="col" className={`${TH} w-[14%]`}>
                Estado
              </th>
              <th scope="col" className={`${TH} w-[18%]`}>
                Cambio de puntaje
              </th>
              <th scope="col" className={`${TH} w-[18%]`}>
                Versiones
              </th>
            </Encabezado>
            <tbody>
              {datos.filas.length === 0 ? (
                <tr>
                  <td colSpan={6} className={`${TD} py-6! text-center text-suave!`}>
                    {hayFiltros(filtros)
                      ? 'No hay propuestas con este filtro.'
                      : 'El optimizador aún no ha dejado propuestas.'}
                  </td>
                </tr>
              ) : null}
              {datos.filas.map((fila) => {
                const agente = fila.agente ? AGENTE[fila.agente] : null;
                return (
                  <tr key={fila.id} className={FILA}>
                    <th scope="row" className={`${TD} text-left font-normal whitespace-nowrap`}>
                      <Link href={`/ia/propuestas/${fila.id}`} className={ENLACE_FILA}>
                        {fechaCorta(fila.createdAt)}
                        <span className="sr-only">
                          : {fila.estado === 'PENDIENTE' ? 'revisar' : 'ver'} la propuesta
                        </span>
                      </Link>
                    </th>
                    <td className={TD}>
                      {agente ? (
                        agente.apodo ? (
                          `${agente.nombre} (${agente.apodo})`
                        ) : (
                          agente.nombre
                        )
                      ) : (
                        <SinDato texto="Sin agente" />
                      )}
                    </td>
                    <td className={TD}>{NOMBRE_TIPO_PROPUESTA[fila.tipo]}</td>
                    <td className={TD}>
                      <Etiqueta tono={TONO_ESTADO_PROPUESTA[fila.estado]}>
                        {NOMBRE_ESTADO_PROPUESTA[fila.estado]}
                      </Etiqueta>
                      {fila.revisadoAt ? (
                        <span className="mt-1 block text-xs text-suave">
                          El {fechaHora(fila.revisadoAt)}
                        </span>
                      ) : null}
                    </td>
                    <td className={`${TD} whitespace-nowrap tabular-nums`}>
                      {textoDelta(fila.deltaPuntaje)}
                    </td>
                    <td className={`${TD} whitespace-nowrap tabular-nums`}>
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
                  </tr>
                );
              })}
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
