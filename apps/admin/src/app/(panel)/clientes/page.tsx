'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { NuevoCliente } from '../../../componentes/nuevo-cliente';
import { EncabezadoPagina } from '../../../componentes/pagina';
import {
  BarraFiltros,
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
import {
  Aviso,
  Boton,
  Campo,
  ENLACE_SECUNDARIO,
  FOCO,
  RegionMensaje,
  Selector,
} from '../../../componentes/ui';
import {
  type ClienteFila,
  documentoCompleto,
  type Lista,
  numero,
  type Pagina,
  TIPOS_CLIENTE,
} from '../../../lib/catalogo';
import { useConsulta } from '../../../lib/datos';
import { consulta, leerFiltros, leerPagina } from '../../../lib/filtros';

const POR_PAGINA = 50;
/** Filtros del diseño más «Tipo», que el usuario pidió conservar (docs/11 §5, etapa 3). */
const DEFINICION = {
  q: 'texto',
  listaId: 'uuid',
  tipo: Object.keys(TIPOS_CLIENTE),
  activo: ['true', 'false'],
} as const;

type Mensaje = { texto: string; tono: 'exito' | 'error' | 'info' };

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
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const [nuevo, setNuevo] = useState({ abierto: false, vez: 0 });
  const [avisos, setAvisos] = useState<string[]>([]);
  // El aviso de «eliminado» se muestra una vez: se guarda y se quita de la dirección, así no
  // vuelve al recargar ni con «Atrás».
  const [eliminado] = useState(() => parametros.get('suprimido') === '1');
  useEffect(() => {
    if (parametros.get('suprimido')) router.replace('/clientes', { scroll: false });
  }, [parametros, router]);
  const datos = clientes.datos;

  return (
    <div className="flex flex-col gap-[18px]">
      <EncabezadoPagina
        titulo="Clientes"
        total={datos?.total ?? null}
        acciones={
          <>
            <Link href="/importaciones" className={ENLACE_SECUNDARIO}>
              Importar desde Excel
            </Link>
            <Boton
              onClick={() => {
                // Sin las listas, el cliente no tendría lista que elegir.
                if (!listas.datos) {
                  setMensaje({
                    texto: listas.error
                      ? 'No se pudieron cargar las listas de precios. Recargue la página e intente de nuevo.'
                      : 'Aún se están cargando las listas de precios. Intente en un momento.',
                    tono: 'error',
                  });
                  return;
                }
                setMensaje(null);
                setAvisos([]);
                setNuevo((anterior) => ({ abierto: true, vez: anterior.vez + 1 }));
              }}
            >
              Nuevo cliente
            </Boton>
          </>
        }
      />

      <NuevoCliente
        key={nuevo.vez}
        abierto={nuevo.abierto}
        listas={listas.datos?.filas ?? []}
        alCerrar={() => setNuevo((anterior) => ({ ...anterior, abierto: false }))}
        alCrear={(creado) => {
          setNuevo((anterior) => ({ ...anterior, abierto: false }));
          setMensaje({
            texto: creado.activo
              ? `Cliente ${creado.nombre} creado. Ya puede identificarse en el asesor con su documento.`
              : `Cliente ${creado.nombre} creado, inactivo: no puede entrar hasta que lo active.`,
            tono: 'exito',
          });
          setAvisos(creado.avisos.map((aviso) => aviso.mensaje));
          clientes.recargar();
        }}
      />

      <BarraFiltros
        nombre="clientes"
        valores={filtros}
        enVivo
        // Diseño: Buscar el doble de ancho y los selectores iguales. En el celular, Buscar entero
        // y los tres selectores en una fila.
        clase="[&>*:not(:first-child)]:flex-[1_1_96px] md:[&>*:not(:first-child)]:flex-[1_1_150px]"
        alFiltrar={(valores, { reemplazar }) => {
          const destino = `/clientes${consulta(
            Object.fromEntries(
              Object.keys(DEFINICION).map((clave) => [clave, valorDe(valores, clave)]),
            ),
          )}`;
          if (reemplazar) router.replace(destino, { scroll: false });
          else router.push(destino, { scroll: false });
        }}
      >
        <Campo
          etiqueta="Buscar"
          name="q"
          type="search"
          maxLength={100}
          defaultValue={filtros.q}
          placeholder="Nombre, correo o número de documento completo."
        />
        <Selector
          // Se monta otra vez al llegar las listas: antes no está la opción del filtro.
          key={listas.datos ? 'con-listas' : 'sin-listas'}
          etiqueta="Lista"
          name="listaId"
          vacia="Todas"
          defaultValue={filtros.listaId}
          opciones={(listas.datos?.filas ?? []).map(
            (lista) => [lista.id, `Lista ${lista.numero}`] as const,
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
      </BarraFiltros>

      {eliminado ? <AvisoSuprimido /> : null}
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />
      {/* Siempre montada: los avisos del alta (correo repetido…) se anuncian al llegar. */}
      <div role="status" aria-atomic="true" className={avisos.length > 0 ? undefined : 'absolute'}>
        {avisos.length > 0 ? (
          <Aviso tono="advertencia" titulo="Creado, con avisos">
            <ul className="list-disc pl-5">
              {avisos.map((aviso) => (
                <li key={aviso}>{aviso}</li>
              ))}
            </ul>
          </Aviso>
        ) : null}
      </div>
      {clientes.error ? (
        <ErrorCarga
          mensaje={clientes.error}
          alReintentar={clientes.recargar}
          desactualizado={datos !== null}
        />
      ) : null}
      {/* Cuántos quedan con los filtros: se anuncia al filtrar en vivo. */}
      <p role="status" className="sr-only">
        {clientes.cargando
          ? 'Cargando clientes…'
          : datos
            ? `${numero(datos.total)} ${datos.total === 1 ? 'cliente' : 'clientes'}.`
            : ''}
      </p>

      {datos ? (
        <Tabla
          titulo="Clientes"
          ocupada={clientes.cargando}
          anchoMinimo={900}
          pie={
            <Paginacion
              nombre="clientes"
              pagina={pagina}
              porPagina={POR_PAGINA}
              total={datos.total}
              enPagina={datos.filas.length}
              hrefDe={(otra) => `/clientes${consulta({ ...filtros, pagina: otra })}`}
            />
          }
        >
          <Encabezado>
            <th scope="col" className={`${TH} w-[26%]`}>
              Nombre
            </th>
            <th scope="col" className={`${TH} w-[16%]`}>
              Documento
            </th>
            <th scope="col" className={`${TH} w-[13%]`}>
              Tipo
            </th>
            <th scope="col" className={`${TH} w-[27%]`}>
              Correo
            </th>
            <th scope="col" className={`${TH} w-[8%]`}>
              Lista
            </th>
            <th scope="col" className={`${TH} w-[10%]`}>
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
                  {/* Diseño `.boton-fila`: el nombre abre la ficha. */}
                  <Link
                    href={`/clientes/${cliente.id}`}
                    className={`inline-flex min-h-11 items-center rounded font-bold text-indigo underline underline-offset-3 hover:text-indigo-osc ${FOCO}`}
                  >
                    {cliente.nombre}
                  </Link>
                </th>
                <td className={`${TD} cifra whitespace-nowrap`}>{documentoCompleto(cliente)}</td>
                <td className={TD}>{TIPOS_CLIENTE[cliente.tipo]}</td>
                <td className={`${TD} break-all`}>{cliente.correo}</td>
                <td className={`${TD} cifra whitespace-nowrap`}>{cliente.lista.numero}</td>
                <td className={TD}>
                  {cliente.activo ? (
                    <Etiqueta tono="bien">Activo</Etiqueta>
                  ) : (
                    <Etiqueta>Inactivo</Etiqueta>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Tabla>
      ) : null}
    </div>
  );
}

/**
 * Confirmación al volver de eliminar un cliente. Recibe el foco para que se lea (una región viva
 * que ya trae el texto al montarse no siempre se anuncia) y no deja el foco en el `<body>`.
 */
function AvisoSuprimido() {
  const caja = useRef<HTMLDivElement>(null);
  useEffect(() => caja.current?.focus(), []);
  return (
    <div
      ref={caja}
      tabIndex={-1}
      role="region"
      aria-label="Cliente eliminado"
      className={`rounded-campo ${FOCO}`}
    >
      <RegionMensaje mensaje="Se eliminó el cliente y sus datos." tono="exito" />
    </div>
  );
}
