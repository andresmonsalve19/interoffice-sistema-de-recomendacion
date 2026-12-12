'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Fragment, Suspense, useRef, useState } from 'react';
import { FormularioInventario } from '../../../componentes/formulario-inventario';
import {
  BarraFiltros,
  ENLACE,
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
} from '../../../componentes/tabla';
import { Boton, Campo, RegionMensaje, Selector } from '../../../componentes/ui';
import {
  type Categoria,
  ESTADOS_PRODUCTO,
  type EstadoProducto,
  type Lista,
  numero,
  type Pagina,
  type ProductoFila,
  pesos,
  TIPOS_PRODUCTO,
} from '../../../lib/catalogo';
import { useConsulta } from '../../../lib/datos';
import { consulta, hayFiltros, leerFiltros, leerPagina } from '../../../lib/filtros';

const POR_PAGINA = 50;
const DEFINICION = {
  q: 'texto',
  categoriaId: 'uuid',
  tipo: Object.keys(TIPOS_PRODUCTO),
  estado: Object.keys(ESTADOS_PRODUCTO),
  activo: ['true', 'false'],
} as const;

const TONO_ESTADO = {
  DISPONIBLE: 'bien',
  AGOTADO: 'alerta',
  PROXIMAMENTE: 'neutro',
  NO_APLICA: 'apagado',
} as const satisfies Record<EstadoProducto, string>;

export default function PaginaProductos() {
  return (
    <Suspense fallback={<p className="text-neutral-700">Cargando productos…</p>}>
      <Productos />
    </Suspense>
  );
}

function Productos() {
  const router = useRouter();
  const parametros = useSearchParams();
  const filtros = leerFiltros(parametros, DEFINICION);
  const pagina = leerPagina(parametros);
  const categorias = useConsulta<{ filas: Categoria[] }>('categorias');
  const listas = useConsulta<{ filas: Lista[] }>('listas');
  const productos = useConsulta<Pagina<ProductoFila>>(
    `productos${consulta({ ...filtros, pagina, porPagina: POR_PAGINA })}`,
  );
  const [editando, setEditando] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const botones = useRef(new Map<string, HTMLButtonElement>());

  const columnasListas = listas.datos?.filas ?? [];
  const filas = productos.datos?.filas ?? [];
  const columnas = 8 + columnasListas.length;

  function cerrar(id: string) {
    setEditando(null);
    botones.current.get(id)?.focus();
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-neutral-900">Productos</h1>
        <p className="mt-1 text-neutral-700">
          Catálogo, inventario y precios por lista (sin IVA). Para cambiar los datos del producto o
          sus precios, abra su ficha.
        </p>
      </div>

      <BarraFiltros
        nombre="productos"
        valores={filtros}
        hrefLimpiar="/productos"
        hayFiltros={hayFiltros(filtros)}
        alFiltrar={(valores) =>
          router.push(
            `/productos${consulta(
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
          ayuda="Código, referencia, nombre o modelo."
        />
        <Selector
          // Se monta otra vez al llegar las categorías: antes no está la opción del filtro.
          key={categorias.datos ? 'con-categorias' : 'sin-categorias'}
          etiqueta="Categoría"
          name="categoriaId"
          vacia="Todas"
          defaultValue={filtros.categoriaId}
          opciones={(categorias.datos?.filas ?? []).map((c) => [c.id, c.nombre] as const)}
        />
        <Selector
          etiqueta="Tipo"
          name="tipo"
          vacia="Todos"
          defaultValue={filtros.tipo}
          opciones={Object.entries(TIPOS_PRODUCTO)}
        />
        <Selector
          etiqueta="Estado"
          name="estado"
          vacia="Todos"
          defaultValue={filtros.estado}
          opciones={Object.entries(ESTADOS_PRODUCTO)}
        />
        <Selector
          etiqueta="Visibilidad"
          name="activo"
          vacia="Todos"
          defaultValue={filtros.activo}
          opciones={[
            ['true', 'Visibles para clientes'],
            ['false', 'Ocultos'],
          ]}
        />
      </BarraFiltros>

      <RegionMensaje mensaje={mensaje} tono="exito" />
      {productos.error ? (
        <ErrorCarga
          mensaje={productos.error}
          alReintentar={productos.recargar}
          desactualizado={productos.datos !== null}
        />
      ) : null}

      <p role="status" className="text-sm text-neutral-700">
        {productos.cargando
          ? 'Cargando productos…'
          : productos.datos
            ? `${numero(productos.datos.total)} ${productos.datos.total === 1 ? 'producto' : 'productos'}.`
            : ''}
      </p>

      {productos.datos ? (
        <>
          <Tabla titulo="Productos" ocupada={productos.cargando}>
            <Encabezado>
              <th scope="col" className={TH}>
                Referencia
              </th>
              <th scope="col" className={TH}>
                Código
              </th>
              <th scope="col" className={TH}>
                Categoría
              </th>
              <th scope="col" className={TH}>
                Tipo
              </th>
              <th scope="col" className={TH}>
                Estado
              </th>
              <th scope="col" className={`${TH} text-right`}>
                Stock
              </th>
              {columnasListas.map((lista) => (
                <th key={lista.id} scope="col" className={`${TH} text-right`}>
                  Lista {lista.numero}
                </th>
              ))}
              <th scope="col" className={TH}>
                Visible
              </th>
              <th scope="col" className={TH}>
                <span className="sr-only">Acciones</span>
              </th>
            </Encabezado>
            <tbody>
              {filas.length === 0 ? (
                <tr>
                  <td colSpan={columnas} className={`${TD} py-6 text-center text-neutral-700`}>
                    No hay productos con estos filtros.
                  </td>
                </tr>
              ) : null}
              {filas.map((producto) => {
                const abierto = editando === producto.id;
                const idPanel = `inventario-${producto.id}`;
                return (
                  <Fragment key={producto.id}>
                    <tr className={FILA}>
                      <th scope="row" className={`${TD} text-left font-normal`}>
                        <Link
                          href={`/productos/${producto.id}`}
                          className={`font-medium ${ENLACE}`}
                        >
                          {producto.referencia}
                        </Link>
                        <span className="block text-neutral-700">{producto.nombre}</span>
                        {producto.esPrueba ? <Etiqueta tono="apagado">Prueba</Etiqueta> : null}
                      </th>
                      <td className={TD}>{producto.codigo ?? <SinDato texto="Sin código" />}</td>
                      <td className={TD}>{producto.categoria.nombre}</td>
                      <td className={TD}>{TIPOS_PRODUCTO[producto.tipo]}</td>
                      <td className={TD}>
                        <Etiqueta tono={TONO_ESTADO[producto.estado]}>
                          {ESTADOS_PRODUCTO[producto.estado]}
                        </Etiqueta>
                      </td>
                      <td className={`${TD} text-right tabular-nums`}>
                        {producto.stock === null ? (
                          <SinDato texto="No aplica" />
                        ) : (
                          numero(producto.stock)
                        )}
                      </td>
                      {columnasListas.map((lista) => {
                        const precio = producto.precios.find((p) => p.priceListId === lista.id);
                        return (
                          <td key={lista.id} className={`${TD} text-right tabular-nums`}>
                            {precio ? pesos(precio.precio) : <SinDato texto="Sin precio" />}
                          </td>
                        );
                      })}
                      <td className={TD}>
                        {producto.activo ? (
                          <Etiqueta tono="bien">Visible</Etiqueta>
                        ) : (
                          <Etiqueta tono="apagado">Oculto</Etiqueta>
                        )}
                      </td>
                      <td className={TD}>
                        <Boton
                          ref={(boton) => {
                            if (boton) botones.current.set(producto.id, boton);
                            else botones.current.delete(producto.id);
                          }}
                          variante="secundario"
                          aria-expanded={abierto}
                          aria-controls={abierto ? idPanel : undefined}
                          onClick={() => {
                            setMensaje(null);
                            setEditando(abierto ? null : producto.id);
                          }}
                        >
                          Inventario
                          <span className="sr-only"> de {producto.referencia}</span>
                        </Boton>
                      </td>
                    </tr>
                    {abierto ? (
                      <tr id={idPanel} className={`${FILA} bg-neutral-50`}>
                        <td colSpan={columnas} className="px-3 py-4">
                          <FormularioInventario
                            producto={producto}
                            alCancelar={() => cerrar(producto.id)}
                            alGuardar={(inventario) => {
                              productos.actualizar((datos) => ({
                                ...datos,
                                filas: datos.filas.map((fila) =>
                                  fila.id === producto.id
                                    ? {
                                        ...fila,
                                        estado: inventario.estado,
                                        stock: inventario.stock,
                                      }
                                    : fila,
                                ),
                              }));
                              setMensaje(`Inventario de ${producto.referencia} guardado.`);
                              cerrar(producto.id);
                            }}
                          />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </Tabla>
          <Paginacion
            nombre="productos"
            pagina={pagina}
            porPagina={POR_PAGINA}
            total={productos.datos.total}
            hrefDe={(otra) => `/productos${consulta({ ...filtros, pagina: otra })}`}
          />
        </>
      ) : null}
    </div>
  );
}
