'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import {
  BarraFiltros,
  ENLACE,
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
import { fechaHora, type Lista, numero, type Pagina } from '../../../lib/catalogo';
import {
  AVISO_FECHAS,
  type ConversacionFila,
  conFechasEnOrden,
  NOMBRE_RETRO,
  PATRON_LISTA,
} from '../../../lib/conversaciones';
import { useConsulta } from '../../../lib/datos';
import { consulta, hayFiltros, leerFiltros, leerPagina } from '../../../lib/filtros';
import { NOMBRE_ESTADO_CONVERSACION, usd } from '../../../lib/gasto';

const POR_PAGINA = 50;
const DEFINICION = {
  desde: 'fecha',
  hasta: 'fecha',
  estado: Object.keys(NOMBRE_ESTADO_CONVERSACION),
  lista: PATRON_LISTA,
  retro: Object.keys(NOMBRE_RETRO),
  clienteId: 'uuid',
} as const;

export default function PaginaConversaciones() {
  return (
    <Suspense fallback={<p className="text-suave">Cargando conversaciones…</p>}>
      <Conversaciones />
    </Suspense>
  );
}

function Conversaciones() {
  const router = useRouter();
  const parametros = useSearchParams();
  const { filtros, intercambiadas } = conFechasEnOrden(leerFiltros(parametros, DEFINICION));
  const pagina = leerPagina(parametros);
  const listas = useConsulta<{ filas: Lista[] }>('listas');
  const conversaciones = useConsulta<Pagina<ConversacionFila>>(
    `conversaciones${consulta({ ...filtros, pagina, porPagina: POR_PAGINA })}`,
  );
  const datos = conversaciones.datos;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[28px] leading-tight font-bold text-indigo">Conversaciones</h1>
        <p className="mt-1 text-suave">
          Las conversaciones de los clientes con el asesor, de la más reciente a la más antigua, con
          las fechas en la hora de Colombia. Abrir una queda registrado en la auditoría: lo que
          escribe el cliente puede traer datos personales.
        </p>
      </div>

      {filtros.clienteId ? (
        <p className="flex flex-wrap items-center gap-x-4 text-sm text-tinta">
          <span>Solo las de un cliente.</span>
          <Link href={`/clientes/${filtros.clienteId}`} className={ENLACE_SUELTO}>
            Ver el cliente
          </Link>
          <Link
            href={`/conversaciones${consulta({ ...filtros, clienteId: '' })}`}
            className={ENLACE_SUELTO}
          >
            Ver las de todos
          </Link>
        </p>
      ) : null}

      <BarraFiltros
        nombre="conversaciones"
        valores={filtros}
        hrefLimpiar="/conversaciones"
        hayFiltros={hayFiltros(filtros)}
        alFiltrar={(valores) => {
          // Si van al revés, la página las ordena al leerlas y lo dice.
          router.push(
            `/conversaciones${consulta({
              desde: valorDe(valores, 'desde'),
              hasta: valorDe(valores, 'hasta'),
              estado: valorDe(valores, 'estado'),
              lista: valorDe(valores, 'lista'),
              retro: valorDe(valores, 'retro'),
              // El cliente no es un campo del formulario: se conserva el de la dirección.
              clienteId: filtros.clienteId,
            })}`,
          );
        }}
      >
        <Campo etiqueta="Desde" name="desde" type="date" defaultValue={filtros.desde} />
        <Campo etiqueta="Hasta" name="hasta" type="date" defaultValue={filtros.hasta} />
        <Selector
          etiqueta="Estado"
          name="estado"
          vacia="Todos"
          defaultValue={filtros.estado}
          opciones={Object.entries(NOMBRE_ESTADO_CONVERSACION)}
        />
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
        <Selector
          etiqueta="Calificación"
          name="retro"
          vacia="Todas"
          defaultValue={filtros.retro}
          opciones={[
            ['UP', 'Con alguna «Útil»'],
            ['DOWN', 'Con alguna «No útil»'],
          ]}
        />
      </BarraFiltros>

      {conversaciones.error ? (
        <ErrorCarga
          mensaje={conversaciones.error}
          alReintentar={conversaciones.recargar}
          desactualizado={datos !== null}
        />
      ) : null}
      <p role="status" className="text-sm text-suave">
        {conversaciones.cargando
          ? 'Cargando conversaciones…'
          : datos
            ? `${numero(datos.total)} ${datos.total === 1 ? 'conversación' : 'conversaciones'}.${
                conversaciones.error
                  ? ' No se pudo actualizar; se muestran los datos anteriores.'
                  : ''
              }${intercambiadas ? AVISO_FECHAS : ''}`
            : ''}
      </p>

      {datos ? (
        <>
          <Tabla titulo="Conversaciones" ocupada={conversaciones.cargando}>
            <Encabezado>
              <th scope="col" className={TH}>
                Inicio
              </th>
              <th scope="col" className={TH}>
                Cliente
              </th>
              <th scope="col" className={TH}>
                Lista
              </th>
              <th scope="col" className={TH}>
                Estado
              </th>
              <th scope="col" className={TH_NUM}>
                Mensajes
              </th>
              <th scope="col" className={TH_NUM}>
                Cotizaciones
              </th>
              <th scope="col" className={TH}>
                Calificaciones
              </th>
              <th scope="col" className={TH_NUM}>
                Costo IA
              </th>
            </Encabezado>
            <tbody>
              {datos.filas.length === 0 ? (
                <tr>
                  <td colSpan={8} className={`${TD} py-6! text-center text-suave!`}>
                    No hay conversaciones con estos filtros.
                  </td>
                </tr>
              ) : null}
              {datos.filas.map((fila) => (
                <tr key={fila.id} className={FILA}>
                  <th scope="row" className={`${TD} text-left font-normal whitespace-nowrap`}>
                    <Link href={`/conversaciones/${fila.id}`} className={`font-medium ${ENLACE}`}>
                      {fechaHora(fila.createdAt)}
                    </Link>
                  </th>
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
                  <td className={TD}>
                    <Etiqueta tono={fila.estado === 'ESCALADA' ? 'alerta' : 'neutro'}>
                      {NOMBRE_ESTADO_CONVERSACION[fila.estado]}
                    </Etiqueta>
                  </td>
                  <td className={`${TD} text-right tabular-nums`}>{numero(fila.mensajes)}</td>
                  <td className={`${TD} text-right tabular-nums`}>{numero(fila.cotizaciones)}</td>
                  <td className={TD}>
                    <Calificaciones positivas={fila.positivas} negativas={fila.negativas} />
                  </td>
                  <td className={`${TD} text-right whitespace-nowrap tabular-nums`}>
                    {usd(fila.costoUsd)}
                  </td>
                </tr>
              ))}
            </tbody>
          </Tabla>
          <Paginacion
            nombre="conversaciones"
            pagina={pagina}
            porPagina={POR_PAGINA}
            total={datos.total}
            enPagina={datos.filas.length}
            hrefDe={(otra) => `/conversaciones${consulta({ ...filtros, pagina: otra })}`}
          />
        </>
      ) : null}
    </div>
  );
}

/** «2 útiles, 1 no útil» en texto: no se apoya solo en íconos ni en color. */
function Calificaciones({ positivas, negativas }: { positivas: number; negativas: number }) {
  if (positivas === 0 && negativas === 0) return <SinDato texto="Sin calificaciones" />;
  return (
    <span className="flex flex-wrap gap-1">
      {positivas > 0 ? (
        <Etiqueta tono="bien">
          {numero(positivas)} {positivas === 1 ? 'útil' : 'útiles'}
        </Etiqueta>
      ) : null}
      {negativas > 0 ? (
        <Etiqueta tono="alerta">
          {numero(negativas)} {negativas === 1 ? 'no útil' : 'no útiles'}
        </Etiqueta>
      ) : null}
    </span>
  );
}
