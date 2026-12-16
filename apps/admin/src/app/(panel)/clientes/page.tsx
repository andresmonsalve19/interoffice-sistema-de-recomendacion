'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef } from 'react';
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
import { Aviso, Campo, Selector } from '../../../componentes/ui';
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
    <Suspense fallback={<p className="text-suave">Cargando clientes…</p>}>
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
        <h1 className="text-[28px] leading-tight font-bold text-indigo">Clientes</h1>
        <p className="mt-1 text-suave">
          El documento del cliente define su lista de precios. Abra la ficha para editarlo, manejar
          su contraseña o suprimir sus datos.
        </p>
      </div>

      {parametros.get('suprimido') === '1' ? <AvisoSuprimido /> : null}

      <BarraFiltros
        nombre="clientes"
        valores={filtros}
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
          // Se monta otra vez al llegar las listas: antes no está la opción del filtro.
          key={listas.datos ? 'con-listas' : 'sin-listas'}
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
        <ErrorCarga
          mensaje={clientes.error}
          alReintentar={clientes.recargar}
          desactualizado={datos !== null}
        />
      ) : null}
      <p role="status" className="text-sm text-suave">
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
                  <td colSpan={6} className={`${TD} py-6! text-center text-suave!`}>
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
            enPagina={datos.filas.length}
            hrefDe={(otra) => `/clientes${consulta({ ...filtros, pagina: otra })}`}
          />
        </>
      ) : null}
    </div>
  );
}

/**
 * Confirmación al volver de suprimir un cliente. Recibe el foco para que se lea (una región viva
 * que ya trae el texto al montarse no siempre se anuncia) y no deja el foco en el `<body>`.
 */
function AvisoSuprimido() {
  const caja = useRef<HTMLDivElement>(null);
  useEffect(() => caja.current?.focus(), []);
  return (
    <div ref={caja} tabIndex={-1} className="outline-none">
      <Aviso tono="exito">Se suprimieron los datos del cliente.</Aviso>
    </div>
  );
}
