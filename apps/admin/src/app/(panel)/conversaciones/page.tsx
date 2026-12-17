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
import { Campo, Selector } from '../../../componentes/ui';
import { fechaHora24, type Lista, numero, type Pagina } from '../../../lib/catalogo';
import {
  AVISO_FECHAS,
  type ConversacionFila,
  conFechasEnOrden,
  NOMBRE_RETRO,
  PATRON_LISTA,
  textoCalificaciones,
} from '../../../lib/conversaciones';
import { useConsulta } from '../../../lib/datos';
import { consulta, leerFiltros, leerPagina } from '../../../lib/filtros';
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
    <div className="flex flex-col gap-[18px]">
      <EncabezadoPagina
        titulo="Conversaciones"
        total={datos?.total ?? null}
        descripcion="Abrir una conversación queda en la auditoría."
      />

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
        enVivo
        // Diseño: columnas iguales de 180 px como mínimo.
        clase="[&>*]:flex-[1_1_180px]"
        alFiltrar={(valores, { reemplazar }) => {
          // Si las fechas van al revés, la página las ordena al leerlas y lo dice.
          const destino = `/conversaciones${consulta({
            estado: valorDe(valores, 'estado'),
            lista: valorDe(valores, 'lista'),
            desde: valorDe(valores, 'desde'),
            hasta: valorDe(valores, 'hasta'),
            retro: valorDe(valores, 'retro'),
            // El cliente no es un campo del formulario: se conserva el de la dirección.
            clienteId: filtros.clienteId,
          })}`;
          if (reemplazar) router.replace(destino, { scroll: false });
          else router.push(destino, { scroll: false });
        }}
      >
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
            (lista) => [String(lista.numero), `Lista ${lista.numero}`] as const,
          )}
        />
        <Campo etiqueta="Desde" name="desde" type="date" defaultValue={filtros.desde} />
        <Campo etiqueta="Hasta" name="hasta" type="date" defaultValue={filtros.hasta} />
        {/* No está en el diseño; el usuario pidió conservarlo (docs/11 §5, etapa 6). */}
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
      {intercambiadas ? <p className="text-sm text-suave">{AVISO_FECHAS.trim()}</p> : null}
      {/* Cuántas quedan con los filtros: se anuncia al filtrar en vivo. */}
      <p role="status" className="sr-only">
        {conversaciones.cargando
          ? 'Cargando conversaciones…'
          : datos
            ? `${numero(datos.total)} ${datos.total === 1 ? 'conversación' : 'conversaciones'}.`
            : ''}
      </p>

      {datos ? (
        <Tabla
          titulo="Conversaciones"
          ocupada={conversaciones.cargando}
          anchoMinimo={1000}
          pie={
            <Paginacion
              nombre="conversaciones"
              pagina={pagina}
              porPagina={POR_PAGINA}
              total={datos.total}
              enPagina={datos.filas.length}
              hrefDe={(otra) => `/conversaciones${consulta({ ...filtros, pagina: otra })}`}
            />
          }
        >
          <Encabezado>
            <th scope="col" className={`${TH} w-[13%]`}>
              Inicio
            </th>
            <th scope="col" className={`${TH} w-[20%]`}>
              Cliente
            </th>
            <th scope="col" className={`${TH} w-[7%]`}>
              Lista
            </th>
            <th scope="col" className={`${TH} w-[10%]`}>
              Estado
            </th>
            <th scope="col" className={`${TH_NUM} w-[10%]`}>
              Mensajes
            </th>
            <th scope="col" className={`${TH_NUM} w-[11%]`}>
              Cotizaciones
            </th>
            <th scope="col" className={`${TH} w-[16%]`}>
              Calificaciones
            </th>
            <th scope="col" className={`${TH_NUM} w-[13%]`}>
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
                  {/* Diseño `.boton-fila`: la fecha abre la conversación. */}
                  <Link href={`/conversaciones/${fila.id}`} className={`cifra ${ENLACE_FILA}`}>
                    {fechaHora24(fila.createdAt)}
                  </Link>
                </th>
                <td className={TD}>
                  {fila.cliente ? fila.cliente.nombre : <SinDato texto="Sin identificar" />}
                </td>
                <td className={`${TD} cifra`}>{fila.lista}</td>
                <td className={TD}>
                  <Etiqueta tono={TONO_ESTADO[fila.estado]}>
                    {NOMBRE_ESTADO_CONVERSACION[fila.estado]}
                  </Etiqueta>
                </td>
                <td className={`${TD} text-right tabular-nums`}>{numero(fila.mensajes)}</td>
                <td className={`${TD} text-right tabular-nums`}>{numero(fila.cotizaciones)}</td>
                <td className={TD}>{textoCalificaciones(fila.positivas, fila.negativas)}</td>
                <td className={`${TD} text-right whitespace-nowrap tabular-nums`}>
                  {usd(fila.costoUsd)}
                </td>
              </tr>
            ))}
          </tbody>
        </Tabla>
      ) : null}
    </div>
  );
}

/** Diseño: activa en verde, cerrada en lila y escalada en ámbar. */
const TONO_ESTADO = { ACTIVA: 'bien', CERRADA: 'neutro', ESCALADA: 'alerta' } as const;
