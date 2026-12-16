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
} from '../../../componentes/tabla';
import { Campo, Selector } from '../../../componentes/ui';
import { fechaHora, type Lista, numero, type Pagina, pesos } from '../../../lib/catalogo';
import {
  AVISO_FECHAS,
  type CotizacionFila,
  conFechasEnOrden,
  envioVisible,
  PATRON_LISTA,
} from '../../../lib/conversaciones';
import { useConsulta } from '../../../lib/datos';
import { consulta, hayFiltros, leerFiltros, leerPagina } from '../../../lib/filtros';

const POR_PAGINA = 50;
const DEFINICION = {
  numero: 'entero',
  desde: 'fecha',
  hasta: 'fecha',
  lista: PATRON_LISTA,
  clienteId: 'uuid',
} as const;

export default function PaginaCotizaciones() {
  return (
    <Suspense fallback={<p className="text-suave">Cargando cotizaciones…</p>}>
      <Cotizaciones />
    </Suspense>
  );
}

function Cotizaciones() {
  const router = useRouter();
  const parametros = useSearchParams();
  const { filtros, intercambiadas } = conFechasEnOrden(leerFiltros(parametros, DEFINICION));
  const pagina = leerPagina(parametros);
  const listas = useConsulta<{ filas: Lista[] }>('listas');
  const cotizaciones = useConsulta<Pagina<CotizacionFila>>(
    `cotizaciones${consulta({ ...filtros, pagina, porPagina: POR_PAGINA })}`,
  );
  const datos = cotizaciones.datos;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[28px] leading-tight font-bold text-indigo">Cotizaciones</h1>
        <p className="mt-1 text-suave">
          Las cotizaciones que generó el asesor, de la más reciente a la más antigua: el subtotal
          sin IVA, el IVA y el total con IVA, en pesos colombianos. Abrir una queda registrado en la
          auditoría, porque muestra los correos a los que se envió.
        </p>
      </div>

      {filtros.clienteId ? (
        <p className="flex flex-wrap items-center gap-x-4 text-sm text-tinta">
          <span>Solo las de un cliente.</span>
          <Link href={`/clientes/${filtros.clienteId}`} className={ENLACE_SUELTO}>
            Ver el cliente
          </Link>
          <Link
            href={`/cotizaciones${consulta({ ...filtros, clienteId: '' })}`}
            className={ENLACE_SUELTO}
          >
            Ver las de todos
          </Link>
        </p>
      ) : null}

      <BarraFiltros
        nombre="cotizaciones"
        valores={filtros}
        hrefLimpiar="/cotizaciones"
        hayFiltros={hayFiltros(filtros)}
        alFiltrar={(valores) => {
          // Si van al revés, la página las ordena al leerlas y lo dice.
          router.push(
            `/cotizaciones${consulta({
              numero: valorDe(valores, 'numero'),
              desde: valorDe(valores, 'desde'),
              hasta: valorDe(valores, 'hasta'),
              lista: valorDe(valores, 'lista'),
              clienteId: filtros.clienteId,
            })}`,
          );
        }}
      >
        <Campo
          etiqueta="Número"
          name="numero"
          inputMode="numeric"
          pattern="[1-9][0-9]{0,8}"
          autoComplete="off"
          defaultValue={filtros.numero}
        />
        <Campo etiqueta="Desde" name="desde" type="date" defaultValue={filtros.desde} />
        <Campo etiqueta="Hasta" name="hasta" type="date" defaultValue={filtros.hasta} />
        <Selector
          key={listas.datos ? 'con-listas' : 'sin-listas'}
          etiqueta="Lista"
          name="lista"
          vacia="Todas"
          defaultValue={filtros.lista}
          ayuda={listas.error ? 'No se pudieron cargar las listas.' : undefined}
          opciones={(listas.datos?.filas ?? []).map(
            (lista) => [String(lista.numero), `Lista ${lista.numero}: ${lista.nombre}`] as const,
          )}
        />
      </BarraFiltros>

      {cotizaciones.error ? (
        <ErrorCarga
          mensaje={cotizaciones.error}
          alReintentar={cotizaciones.recargar}
          desactualizado={datos !== null}
        />
      ) : null}
      <p role="status" className="text-sm text-suave">
        {cotizaciones.cargando
          ? 'Cargando cotizaciones…'
          : datos
            ? `${numero(datos.total)} ${datos.total === 1 ? 'cotización' : 'cotizaciones'}.${
                cotizaciones.error
                  ? ' No se pudo actualizar; se muestran los datos anteriores.'
                  : ''
              }${intercambiadas ? AVISO_FECHAS : ''}`
            : ''}
      </p>

      {datos ? (
        <>
          <Tabla titulo="Cotizaciones" ocupada={cotizaciones.cargando}>
            <Encabezado>
              <th scope="col" className={TH}>
                Número
              </th>
              <th scope="col" className={TH}>
                Fecha
              </th>
              <th scope="col" className={TH}>
                Cliente
              </th>
              <th scope="col" className={TH}>
                Lista
              </th>
              <th scope="col" className={TH_NUM}>
                Ítems
              </th>
              <th scope="col" className={TH_NUM}>
                Subtotal
              </th>
              <th scope="col" className={TH_NUM}>
                IVA
              </th>
              <th scope="col" className={TH_NUM}>
                Total
              </th>
              <th scope="col" className={TH}>
                Envío
              </th>
            </Encabezado>
            <tbody>
              {datos.filas.length === 0 ? (
                <tr>
                  <td colSpan={9} className={`${TD} py-6! text-center text-suave!`}>
                    No hay cotizaciones con estos filtros.
                  </td>
                </tr>
              ) : null}
              {datos.filas.map((fila) => (
                <tr key={fila.id} className={FILA}>
                  <th scope="row" className={`${TD} text-left font-normal whitespace-nowrap`}>
                    <Link
                      href={`/cotizaciones/${fila.id}`}
                      className={`min-w-11 font-medium ${ENLACE_SUELTO}`}
                    >
                      <span className="sr-only">Cotización </span>N.º {fila.numero}
                    </Link>
                  </th>
                  <td className={`${TD} whitespace-nowrap`}>{fechaHora(fila.createdAt)}</td>
                  <td className={TD}>
                    {fila.cliente ? (
                      <>
                        {fila.cliente.nombre}{' '}
                        {fila.cliente.esPrueba ? <Etiqueta tono="apagado">Prueba</Etiqueta> : null}
                      </>
                    ) : (
                      <SinDato texto="Sin identificar" />
                    )}
                  </td>
                  <td className={`${TD} whitespace-nowrap`}>Lista {fila.lista}</td>
                  <td className={`${TD} text-right tabular-nums`}>{numero(fila.items)}</td>
                  <td className={`${TD} text-right whitespace-nowrap tabular-nums`}>
                    {pesos(fila.subtotal)}
                  </td>
                  <td className={`${TD} text-right whitespace-nowrap tabular-nums`}>
                    {pesos(fila.iva)}
                  </td>
                  <td className={`${TD} text-right font-medium whitespace-nowrap tabular-nums`}>
                    {pesos(fila.total)}
                  </td>
                  <td className={`${TD} whitespace-nowrap`}>
                    <Etiqueta tono={envioVisible(fila.envioEstado).tono}>
                      {envioVisible(fila.envioEstado).texto}
                    </Etiqueta>
                  </td>
                </tr>
              ))}
            </tbody>
          </Tabla>
          <Paginacion
            nombre="cotizaciones"
            pagina={pagina}
            porPagina={POR_PAGINA}
            total={datos.total}
            enPagina={datos.filas.length}
            hrefDe={(otra) => `/cotizaciones${consulta({ ...filtros, pagina: otra })}`}
          />
        </>
      ) : null}
    </div>
  );
}
