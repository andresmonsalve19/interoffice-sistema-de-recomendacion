'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { EncabezadoPagina } from '../../../componentes/pagina';
import {
  BarraFiltros,
  ENLACE_FILA,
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
import { AYUDA, Campo, Selector } from '../../../componentes/ui';
import {
  fechaCorta,
  type Lista,
  numero,
  numeroCotizacion,
  type Pagina,
  pesos,
} from '../../../lib/catalogo';
import {
  AVISO_FECHAS,
  type CotizacionFila,
  conFechasEnOrden,
  NOMBRE_MOTIVO_PERDIDA,
  NOMBRE_VENTA,
  PATRON_LISTA,
  TONO_VENTA,
} from '../../../lib/conversaciones';
import { useConsulta } from '../../../lib/datos';
import { consulta, leerFiltros, leerPagina } from '../../../lib/filtros';

const POR_PAGINA = 50;
const DEFINICION = {
  lista: PATRON_LISTA,
  desde: 'fecha',
  hasta: 'fecha',
  numero: 'entero',
  venta: Object.keys(NOMBRE_VENTA),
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
    <div className="flex flex-col gap-[18px]">
      <EncabezadoPagina
        titulo="Cotizaciones"
        descripcion="Las cotizaciones que generó el asesor, de la más reciente a la más antigua: el subtotal sin IVA, el IVA y el total con IVA, en pesos colombianos. Abrir una queda registrado en la auditoría, porque muestra los correos a los que se envió."
      />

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
        enVivo
        alFiltrar={(valores, { reemplazar }) => {
          // Si las fechas van al revés, la página las ordena al leerlas y lo dice.
          const destino = `/cotizaciones${consulta({
            lista: valorDe(valores, 'lista'),
            desde: valorDe(valores, 'desde'),
            hasta: valorDe(valores, 'hasta'),
            // «N.º 000059», «000059» o «59»: lo mismo (el panel muestra los ceros, la API no).
            numero: valorDe(valores, 'numero').replace(/\D/g, '').replace(/^0+/, ''),
            venta: valorDe(valores, 'venta'),
            // El cliente no es un campo del formulario: se conserva el de la dirección.
            clienteId: filtros.clienteId,
          })}`;
          if (reemplazar) router.replace(destino, { scroll: false });
          else router.push(destino, { scroll: false });
        }}
      >
        <div className="min-w-[220px]">
          <Selector
            key={listas.datos ? 'con-listas' : 'sin-listas'}
            etiqueta="Lista de precios"
            name="lista"
            vacia="Todas"
            defaultValue={filtros.lista}
            ayuda={listas.error ? 'No se pudieron cargar las listas.' : undefined}
            opciones={(listas.datos?.filas ?? []).map(
              (lista) => [String(lista.numero), `Lista ${lista.numero}`] as const,
            )}
          />
        </div>
        <Campo etiqueta="Desde" name="desde" type="date" defaultValue={filtros.desde} />
        <Campo etiqueta="Hasta" name="hasta" type="date" defaultValue={filtros.hasta} />
        {/* No está en el diseño; el usuario pidió conservarlo (docs/11 §5, etapa 6). */}
        <Campo
          etiqueta="Número"
          name="numero"
          inputMode="numeric"
          autoComplete="off"
          ayuda="Con o sin ceros: 59 o 000059."
          defaultValue={filtros.numero}
        />
        {/* La venta (docs/11 tarea 6.3). */}
        <Selector
          etiqueta="Venta"
          name="venta"
          vacia="Todas"
          defaultValue={filtros.venta}
          opciones={Object.entries(NOMBRE_VENTA)}
        />
      </BarraFiltros>

      {cotizaciones.error ? (
        <ErrorCarga
          mensaje={cotizaciones.error}
          alReintentar={cotizaciones.recargar}
          desactualizado={datos !== null}
        />
      ) : null}
      {/* Diseño: «5 cotizaciones.» Se anuncia al filtrar en vivo. */}
      <p role="status" className={AYUDA}>
        {cotizaciones.cargando
          ? 'Cargando cotizaciones…'
          : datos
            ? `${numero(datos.total)} ${datos.total === 1 ? 'cotización' : 'cotizaciones'}.${
                intercambiadas ? AVISO_FECHAS : ''
              }`
            : ''}
      </p>

      {datos ? (
        <Tabla
          titulo="Cotizaciones"
          ocupada={cotizaciones.cargando}
          anchoMinimo={1040}
          pie={
            <Paginacion
              nombre="cotizaciones"
              pagina={pagina}
              porPagina={POR_PAGINA}
              total={datos.total}
              enPagina={datos.filas.length}
              hrefDe={(otra) => `/cotizaciones${consulta({ ...filtros, pagina: otra })}`}
            />
          }
        >
          <Encabezado>
            <th scope="col" className={`${TH} w-[11%]`}>
              Número
            </th>
            <th scope="col" className={`${TH} w-[10%]`}>
              Fecha
            </th>
            <th scope="col" className={`${TH} w-[20%]`}>
              Cliente
            </th>
            <th scope="col" className={`${TH} w-[7%]`}>
              Lista
            </th>
            <th scope="col" className={`${TH_NUM} w-[6%]`}>
              Ítems
            </th>
            <th scope="col" className={`${TH_NUM} w-[12%]`}>
              Subtotal
            </th>
            <th scope="col" className={`${TH_NUM} w-[10%]`}>
              IVA
            </th>
            <th scope="col" className={`${TH_NUM} w-[12%]`}>
              Total
            </th>
            <th scope="col" className={`${TH} w-[12%]`}>
              Venta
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
                    className={`${ENLACE_FILA} font-mono text-[13px]`}
                  >
                    {numeroCotizacion(fila.numero)}
                    <span className="sr-only">, abrir la cotización</span>
                  </Link>
                </th>
                <td className={`${TD} cifra whitespace-nowrap`}>{fechaCorta(fila.createdAt)}</td>
                <td className={TD}>
                  {fila.cliente ? fila.cliente.nombre : <SinDato texto="Sin identificar" />}
                </td>
                <td className={`${TD} whitespace-nowrap`}>Lista {fila.lista}</td>
                {/* Diseño: «Ítems» son las unidades (6 + 4 + 2 = 12). */}
                <td className={`${TD} text-right tabular-nums`}>{numero(fila.unidades)}</td>
                <td className={`${TD} text-right whitespace-nowrap tabular-nums`}>
                  {pesos(fila.subtotal)}
                </td>
                <td className={`${TD} text-right whitespace-nowrap tabular-nums`}>
                  {pesos(fila.iva)}
                </td>
                <td className={`${TD} text-right font-bold whitespace-nowrap tabular-nums`}>
                  {pesos(fila.total)}
                </td>
                <td className={TD}>
                  <Etiqueta tono={TONO_VENTA[fila.venta.estado]}>
                    {NOMBRE_VENTA[fila.venta.estado]}
                  </Etiqueta>
                  {fila.venta.motivo ? (
                    <span className="mt-1 block text-xs text-suave">
                      {NOMBRE_MOTIVO_PERDIDA[fila.venta.motivo]}
                    </span>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </Tabla>
      ) : null}
    </div>
  );
}
