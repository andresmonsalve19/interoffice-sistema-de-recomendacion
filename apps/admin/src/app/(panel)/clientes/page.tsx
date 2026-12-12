'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import {
  BarraFiltros,
  ENLACE,
  Encabezado,
  ErrorCarga,
  Etiqueta,
  FILA,
  Paginacion,
  TD,
  TH,
  Tabla,
  valorDe,
} from '../../../componentes/tabla';
import { Campo, Selector } from '../../../componentes/ui';
import {
  type ClienteFila,
  documentoCompleto,
  type Lista,
  numero,
  type Pagina,
  TIPOS_CLIENTE,
} from '../../../lib/catalogo';
import { useConsulta } from '../../../lib/datos';
import { consulta, hayFiltros, leerFiltros, leerPagina } from '../../../lib/filtros';

const POR_PAGINA = 50;
const DEFINICION = {
  q: 'texto',
  listaId: 'uuid',
  tipo: Object.keys(TIPOS_CLIENTE),
  activo: ['true', 'false'],
  esPrueba: ['true', 'false'],
} as const;

export default function PaginaClientes() {
  return (
    <Suspense fallback={<p className="text-neutral-700">Cargando clientes…</p>}>
      <Clientes />
    </Suspense>
  );
}

function Clientes() {
  const router = useRouter();
  const parametros = useSearchParams();
  const filtros = leerFiltros(parametros, DEFINICION);
  const pagina = leerPagina(parametros);
  const listas = useConsulta<{ filas: Lista[] }>('listas');
  const clientes = useConsulta<Pagina<ClienteFila>>(
    `clientes${consulta({ ...filtros, pagina, porPagina: POR_PAGINA })}`,
  );
  const datos = clientes.datos;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-neutral-900">Clientes</h1>
        <p className="mt-1 text-neutral-700">
          El documento del cliente define su lista de precios. Abra la ficha para editarlo, ver sus
          códigos equivocados o suprimir sus datos.
        </p>
      </div>

      <BarraFiltros
        key={parametros.toString()}
        nombre="clientes"
        hrefLimpiar="/clientes"
        hayFiltros={hayFiltros(filtros)}
        alFiltrar={(valores) =>
          router.push(
            `/clientes${consulta(
              Object.fromEntries(
                Object.keys(DEFINICION).map((clave) => [clave, valorDe(valores, clave)]),
              ),
            )}`,
          )
        }
      >
        <Campo
          etiqueta="Buscar"
          name="q"
          type="search"
          maxLength={100}
          defaultValue={filtros.q}
          ayuda="Nombre, correo o número de documento completo."
        />
        <Selector
          etiqueta="Lista"
          name="listaId"
          vacia="Todas"
          defaultValue={filtros.listaId}
          opciones={(listas.datos?.filas ?? []).map(
            (lista) => [lista.id, `Lista ${lista.numero}: ${lista.nombre}`] as const,
          )}
        />
        <Selector
          etiqueta="Tipo"
          name="tipo"
          vacia="Todos"
          defaultValue={filtros.tipo}
          opciones={Object.entries(TIPOS_CLIENTE)}
        />
        <Selector
          etiqueta="Estado"
          name="activo"
          vacia="Todos"
          defaultValue={filtros.activo}
          opciones={[
            ['true', 'Activos'],
            ['false', 'Inactivos'],
          ]}
        />
        <Selector
          etiqueta="Datos de prueba"
          name="esPrueba"
          vacia="Todos"
          defaultValue={filtros.esPrueba}
          opciones={[
            ['true', 'Solo de prueba'],
            ['false', 'Sin los de prueba'],
          ]}
        />
      </BarraFiltros>

      {clientes.error ? (
        <ErrorCarga mensaje={clientes.error} alReintentar={clientes.recargar} />
      ) : null}
      <p role="status" className="text-sm text-neutral-700">
        {clientes.cargando
          ? 'Cargando clientes…'
          : datos
            ? `${numero(datos.total)} ${datos.total === 1 ? 'cliente' : 'clientes'}.`
            : ''}
      </p>

      {datos ? (
        <>
          <Tabla titulo="Clientes" ocupada={clientes.cargando}>
            <Encabezado>
              <th scope="col" className={TH}>
                Nombre
              </th>
              <th scope="col" className={TH}>
                Documento
              </th>
              <th scope="col" className={TH}>
                Tipo
              </th>
              <th scope="col" className={TH}>
                Correo
              </th>
              <th scope="col" className={TH}>
                Lista
              </th>
              <th scope="col" className={TH}>
                Estado
              </th>
            </Encabezado>
            <tbody>
              {datos.filas.length === 0 ? (
                <tr>
                  <td colSpan={6} className={`${TD} py-6 text-center text-neutral-700`}>
                    No hay clientes con estos filtros.
                  </td>
                </tr>
              ) : null}
              {datos.filas.map((cliente) => (
                <tr key={cliente.id} className={FILA}>
                  <th scope="row" className={`${TD} text-left font-normal`}>
                    <Link href={`/clientes/${cliente.id}`} className={`font-medium ${ENLACE}`}>
                      {cliente.nombre}
                    </Link>
                  </th>
                  <td className={`${TD} whitespace-nowrap tabular-nums`}>
                    {documentoCompleto(cliente)}
                  </td>
                  <td className={TD}>{TIPOS_CLIENTE[cliente.tipo]}</td>
                  <td className={`${TD} break-all`}>{cliente.correo}</td>
                  <td className={`${TD} whitespace-nowrap`}>Lista {cliente.lista.numero}</td>
                  <td className={TD}>
                    <span className="flex flex-wrap gap-1">
                      {cliente.activo ? (
                        <Etiqueta tono="bien">Activo</Etiqueta>
                      ) : (
                        <Etiqueta tono="apagado">Inactivo</Etiqueta>
                      )}
                      {cliente.esPrueba ? <Etiqueta tono="apagado">Prueba</Etiqueta> : null}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </Tabla>
          <Paginacion
            nombre="clientes"
            pagina={pagina}
            porPagina={POR_PAGINA}
            total={datos.total}
            hrefDe={(otra) => `/clientes${consulta({ ...filtros, pagina: otra })}`}
          />
        </>
      ) : null}
    </div>
  );
}
