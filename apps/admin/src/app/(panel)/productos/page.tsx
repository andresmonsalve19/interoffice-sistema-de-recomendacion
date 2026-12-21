'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Fragment, Suspense, useRef, useState } from 'react';
import { CeldaPrecio } from '../../../componentes/celda-precio';
import { useEliminarProducto } from '../../../componentes/eliminar-producto';
import { MiniFoto, Stock } from '../../../componentes/foto-producto';
import { FormularioInventario } from '../../../componentes/formulario-inventario';
import { NuevoProducto } from '../../../componentes/nuevo-producto';
import { EncabezadoPagina } from '../../../componentes/pagina';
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
  TH_NUM,
  Tabla,
  valorDe,
} from '../../../componentes/tabla';
import {
  Boton,
  Campo,
  ENLACE_SECUNDARIO,
  FOCO,
  RegionMensaje,
  Selector,
} from '../../../componentes/ui';
import { segmento } from '../../../lib/api';
import {
  type Categoria,
  ESTADOS_PRODUCTO,
  type EstadoProducto,
  type Lista,
  type Pagina,
  numero,
  type ProductoFila,
  TIPOS_PRODUCTO,
} from '../../../lib/catalogo';
import { useConsulta } from '../../../lib/datos';
import { resultadoDeError } from '../../../lib/errores';
import { consulta, leerFiltros, leerPagina } from '../../../lib/filtros';

const POR_PAGINA = 50;
const DEFINICION = {
  q: 'texto',
  categoriaId: 'uuid',
  tipo: Object.keys(TIPOS_PRODUCTO),
  estado: Object.keys(ESTADOS_PRODUCTO),
  activo: ['true', 'false'],
} as const;

/** Diseño: `chip ok` disponible, `chip er` agotado y `chip av` los demás. */
const TONO_ESTADO = {
  DISPONIBLE: 'bien',
  AGOTADO: 'error',
  PROXIMAMENTE: 'alerta',
  NO_APLICA: 'alerta',
} as const satisfies Record<EstadoProducto, string>;

/** Botón de acción de una fila (diseño `.btn.suave.chico`). */
const ACCION_FILA = `inline-flex min-h-9 pointer-coarse:min-h-11 items-center rounded-boton px-2 text-sm font-semibold whitespace-nowrap text-indigo hover:bg-lila ${FOCO}`;

export default function PaginaProductos() {
  return (
    <Suspense fallback={<p className="text-suave">Cargando productos…</p>}>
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
  const [inventario, setInventario] = useState<string | null>(null);
  const [precio, setPrecio] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<{
    texto: string;
    tono: 'exito' | 'error' | 'info';
  } | null>(null);
  const [nuevo, setNuevo] = useState({ abierto: false, vez: 0 });
  const botonesInventario = useRef(new Map<string, HTMLButtonElement>());

  const columnasListas = listas.datos?.filas ?? [];
  const filas = productos.datos?.filas ?? [];
  const columnas = 8 + columnasListas.length;

  const eliminar = useEliminarProducto({
    alEliminar: (producto) => {
      setMensaje({
        texto: `${producto.referencia} eliminado. Queda en la auditoría.`,
        tono: 'exito',
      });
      productos.recargar();
    },
    alOcultar: (producto) => {
      setMensaje({
        texto: `${producto.referencia} quedó oculto: ya no se ve en el asesor. Queda en la auditoría.`,
        tono: 'exito',
      });
      productos.actualizar((datos) => ({
        ...datos,
        filas: datos.filas.map((fila) =>
          fila.id === producto.id ? { ...fila, activo: false } : fila,
        ),
      }));
    },
  });

  function cerrarInventario(id: string) {
    setInventario(null);
    botonesInventario.current.get(id)?.focus();
  }

  return (
    <div className="flex flex-col gap-[18px]">
      <EncabezadoPagina
        titulo="Productos"
        total={productos.datos?.total ?? null}
        acciones={
          <>
            <Link href="/importaciones" className={ENLACE_SECUNDARIO}>
              Importar desde Excel
            </Link>
            <Boton
              onClick={() => {
                // Sin las listas, el producto se crearía sin precios y sin aviso.
                if (!listas.datos || !categorias.datos) {
                  setMensaje({
                    texto:
                      listas.error || categorias.error
                        ? 'No se pudieron cargar las listas de precios o las categorías. Recargue la página e intente de nuevo.'
                        : 'Aún se están cargando las listas de precios. Intente en un momento.',
                    tono: 'error',
                  });
                  return;
                }
                setMensaje(null);
                setNuevo((anterior) => ({ abierto: true, vez: anterior.vez + 1 }));
              }}
            >
              Nuevo producto
            </Boton>
          </>
        }
      />

      <NuevoProducto
        key={nuevo.vez}
        abierto={nuevo.abierto}
        categorias={categorias.datos?.filas ?? []}
        listas={columnasListas}
        alCerrar={() => setNuevo((anterior) => ({ ...anterior, abierto: false }))}
        alCrear={(creado, falloImagen) => {
          setNuevo((anterior) => ({ ...anterior, abierto: false }));
          setMensaje({
            texto: falloImagen
              ? `${creado.referencia} quedó creado, pero sin su imagen. ${falloImagen} Súbala en la ficha del producto.`
              : `${creado.referencia} creado. Queda en la auditoría.`,
            tono: falloImagen ? 'error' : 'exito',
          });
          productos.recargar();
        }}
      />
      {eliminar.dialogo}

      <BarraFiltros
        nombre="productos"
        valores={filtros}
        enVivo
        // Diseño: Tipo y Visibilidad tienen su propia base de ancho.
        clase="[&>*:nth-child(3)]:flex-[1_1_130px] [&>*:nth-child(5)]:flex-[1_1_170px]"
        alFiltrar={(valores, { reemplazar }) => {
          const destino = `/productos${consulta(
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
          placeholder="Código, referencia, nombre o modelo."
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

      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />
      {productos.error ? (
        <ErrorCarga
          mensaje={productos.error}
          alReintentar={productos.recargar}
          desactualizado={productos.datos !== null}
        />
      ) : null}
      {/* Cuántos quedan con los filtros: se anuncia al filtrar en vivo. */}
      <p role="status" className="sr-only">
        {productos.cargando
          ? 'Cargando productos…'
          : productos.datos
            ? `${numero(productos.datos.total)} ${productos.datos.total === 1 ? 'producto' : 'productos'}.`
            : ''}
      </p>

      {productos.datos ? (
        <Tabla
          titulo="Productos"
          leyenda="Toque un precio para cambiarlo. Enter guarda; Esc cancela. Precios en pesos, sin IVA."
          ocupada={productos.cargando}
          // Una columna por lista: cada una de más ensancha la tabla, que se desplaza.
          anchoMinimo={1080 + Math.max(0, columnasListas.length - 2) * 110}
          compacta
          pie={
            <Paginacion
              nombre="productos"
              pagina={pagina}
              porPagina={POR_PAGINA}
              total={productos.datos.total}
              enPagina={filas.length}
              hrefDe={(otra) => `/productos${consulta({ ...filtros, pagina: otra })}`}
            />
          }
        >
          <Encabezado>
            <th scope="col" className={`${TH} w-[6%]`}>
              <span className="sr-only">Foto</span>
            </th>
            <th scope="col" className={`${TH} w-[17%]`}>
              Referencia
            </th>
            <th scope="col" className={`${TH} w-[12%]`}>
              Código
            </th>
            <th scope="col" className={`${TH} w-[8%]`}>
              Tipo
            </th>
            <th scope="col" className={`${TH} w-[11%]`}>
              Estado
            </th>
            <th scope="col" className={`${TH_NUM} w-[10%]`}>
              Stock
            </th>
            {columnasListas.map((lista) => (
              <th key={lista.id} scope="col" className={`${TH_NUM} w-[9%]`}>
                Lista {lista.numero}
              </th>
            ))}
            <th scope="col" className={`${TH} w-[7%]`}>
              Visible
            </th>
            <th scope="col" className={`${TH} w-[9%]`}>
              <span className="sr-only">Acciones</span>
            </th>
          </Encabezado>
          <tbody>
            {filas.length === 0 ? (
              <tr>
                <td colSpan={columnas} className={`${TD} py-6! text-center text-suave!`}>
                  No hay productos con estos filtros.
                </td>
              </tr>
            ) : null}
            {filas.map((producto) => {
              const abierto = inventario === producto.id;
              const idPanel = `inventario-${producto.id}`;
              return (
                <Fragment key={producto.id}>
                  <tr className={FILA}>
                    <td className={TD}>
                      <MiniFoto ruta={producto.imagenes[0]?.path ?? null} />
                    </td>
                    <th scope="row" className={`${TD} text-left font-normal`}>
                      <Link
                        href={`/productos/${producto.id}`}
                        className={`font-bold text-indigo underline underline-offset-3 hover:text-indigo-osc ${FOCO}`}
                      >
                        {producto.referencia}
                      </Link>
                      <span className="block text-[13px] text-suave">
                        {producto.categoria.nombre}
                      </span>
                    </th>
                    <td className={`${TD} cifra whitespace-nowrap`}>
                      {producto.codigo ?? <SinDato texto="Sin código" />}
                    </td>
                    <td className={TD}>{TIPOS_PRODUCTO[producto.tipo]}</td>
                    <td className={TD}>
                      <Etiqueta tono={TONO_ESTADO[producto.estado]}>
                        {ESTADOS_PRODUCTO[producto.estado]}
                      </Etiqueta>
                    </td>
                    <td className={`${TD} cifra text-right whitespace-nowrap`}>
                      {producto.stock === null ? (
                        <SinDato texto="No aplica" />
                      ) : (
                        <Stock stock={producto.stock} />
                      )}
                    </td>
                    {columnasListas.map((lista) => {
                      const actual =
                        producto.precios.find((p) => p.priceListId === lista.id)?.precio ?? null;
                      const clave = `${producto.id}:${lista.id}`;
                      return (
                        <td key={lista.id} className={`${TD} cifra text-right`}>
                          <CeldaPrecio
                            precio={actual}
                            ruta={`listas/${segmento(lista.id)}/productos/${segmento(producto.id)}`}
                            nombreCampo={`Lista ${lista.numero} de ${producto.referencia}`}
                            nombreBoton={`${actual === null ? 'Poner' : 'Cambiar'} el precio de lista ${lista.numero} de ${producto.referencia}`}
                            editando={precio === clave}
                            alEditar={() => {
                              setMensaje(null);
                              setPrecio(clave);
                            }}
                            // Solo cierra si sigue abierta esta celda: un guardado lento no cierra otra.
                            alTerminar={() =>
                              setPrecio((abierta) => (abierta === clave ? null : abierta))
                            }
                            alFallar={(texto) => setMensaje({ texto, tono: 'error' })}
                            alGuardar={(valor) => {
                              productos.actualizar((datos) => ({
                                ...datos,
                                filas: datos.filas.map((fila) =>
                                  fila.id === producto.id
                                    ? {
                                        ...fila,
                                        precios: [
                                          ...fila.precios.filter((p) => p.priceListId !== lista.id),
                                          { priceListId: lista.id, precio: valor },
                                        ],
                                      }
                                    : fila,
                                ),
                              }));
                              setMensaje({
                                texto: `Precio de ${producto.referencia} guardado. Queda en la auditoría.`,
                                tono: 'exito',
                              });
                            }}
                          />
                        </td>
                      );
                    })}
                    <td className={TD}>
                      {producto.activo ? (
                        <Etiqueta tono="bien">Visible</Etiqueta>
                      ) : (
                        <Etiqueta>Oculto</Etiqueta>
                      )}
                    </td>
                    <td className={TD}>
                      <div className="flex justify-end">
                        <button
                          ref={(boton) => {
                            if (boton) botonesInventario.current.set(producto.id, boton);
                            else botonesInventario.current.delete(producto.id);
                          }}
                          type="button"
                          aria-expanded={abierto}
                          aria-controls={abierto ? idPanel : undefined}
                          aria-label={`Inventario de ${producto.referencia}`}
                          onClick={() => {
                            setMensaje(null);
                            setInventario(abierto ? null : producto.id);
                          }}
                          className={ACCION_FILA}
                        >
                          Inventario
                        </button>
                        <button
                          type="button"
                          aria-label={`Eliminar ${producto.referencia}`}
                          onClick={() => {
                            setMensaje(null);
                            eliminar.pedir(producto).catch((fallo: unknown) => {
                              const { texto, tono } = resultadoDeError(fallo);
                              setMensaje({ texto, tono });
                            });
                          }}
                          className={ACCION_FILA}
                        >
                          Eliminar
                        </button>
                      </div>
                    </td>
                  </tr>
                  {abierto ? (
                    <tr id={idPanel} className={`${FILA} bg-arena-clara`}>
                      <td colSpan={columnas} className="px-3 py-4">
                        <FormularioInventario
                          producto={producto}
                          alCancelar={() => cerrarInventario(producto.id)}
                          alGuardar={(nuevoInventario) => {
                            productos.actualizar((datos) => ({
                              ...datos,
                              filas: datos.filas.map((fila) =>
                                fila.id === producto.id
                                  ? {
                                      ...fila,
                                      estado: nuevoInventario.estado,
                                      stock: nuevoInventario.stock,
                                    }
                                  : fila,
                              ),
                            }));
                            setMensaje({
                              texto: `Inventario de ${producto.referencia} guardado. Queda en la auditoría.`,
                              tono: 'exito',
                            });
                            cerrarInventario(producto.id);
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
      ) : null}
    </div>
  );
}
