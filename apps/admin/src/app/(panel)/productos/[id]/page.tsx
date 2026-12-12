'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { type FormEvent, useRef, useState } from 'react';
import { EditorPrecio } from '../../../../componentes/editor-precio';
import { FormularioInventario } from '../../../../componentes/formulario-inventario';
import {
  ENLACE,
  Encabezado,
  ErrorCarga,
  Etiqueta,
  FILA,
  SinDato,
  TD,
  TH,
  Tabla,
} from '../../../../componentes/tabla';
import {
  AreaTexto,
  Boton,
  Campo,
  Casilla,
  RegionMensaje,
  Selector,
  Tarjeta,
} from '../../../../componentes/ui';
import { segmento } from '../../../../lib/api';
import {
  type Categoria,
  ESTADOS_PRODUCTO,
  fechaHora,
  type Lista,
  type Movimiento,
  numero,
  type Pagina,
  type ProductoDetalle,
  TIPOS_PRODUCTO,
  type TipoProducto,
} from '../../../../lib/catalogo';
import { useConsulta, useEnvio } from '../../../../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../../../../lib/errores';
import { esUuid } from '../../../../lib/filtros';
import { useValores } from '../../../../lib/formulario';
import { useSesion } from '../../../../lib/sesion';
import { useTitulo } from '../../../../lib/titulo';

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };

export default function PaginaProducto() {
  const { id } = useParams<{ id: string }>();
  const valido = esUuid(id);
  const producto = useConsulta<ProductoDetalle>(valido ? `productos/${segmento(id)}` : null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  useTitulo(producto.datos?.nombre ?? null, 'Productos');

  const volver = (
    <Link href="/productos" className={`text-sm ${ENLACE}`}>
      Volver a productos
    </Link>
  );

  if (!valido) {
    return (
      <div className="flex flex-col gap-4">
        {volver}
        <h1 className="text-2xl font-semibold text-neutral-900">Producto no encontrado</h1>
        <p className="text-neutral-700">La dirección no corresponde a un producto.</p>
      </div>
    );
  }

  const datos = producto.datos;
  return (
    <div className="flex flex-col gap-6">
      {volver}
      {producto.error && !datos ? (
        <>
          <h1 className="text-2xl font-semibold text-neutral-900">Producto</h1>
          <ErrorCarga mensaje={producto.error} alReintentar={producto.recargar} />
        </>
      ) : null}
      {producto.error && datos ? (
        <ErrorCarga mensaje={producto.error} alReintentar={producto.recargar} desactualizado />
      ) : null}
      {!datos ? (
        producto.error ? null : (
          <p role="status" className="text-neutral-700">
            Cargando producto…
          </p>
        )
      ) : (
        <>
          <div>
            <h1 className="text-2xl font-semibold text-neutral-900">{datos.referencia}</h1>
            <p className="mt-1 text-neutral-700">{datos.nombre}</p>
            <p className="mt-2 flex flex-wrap gap-2">
              <Etiqueta tono={datos.activo ? 'bien' : 'apagado'}>
                {datos.activo ? 'Visible para clientes' : 'Oculto'}
              </Etiqueta>
              <Etiqueta>{ESTADOS_PRODUCTO[datos.estado]}</Etiqueta>
              {datos.esPrueba ? <Etiqueta tono="apagado">Dato de prueba</Etiqueta> : null}
            </p>
          </div>
          <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />
          <DatosCatalogo
            producto={datos}
            alGuardar={(texto) => {
              setMensaje({ texto, tono: 'exito' });
              producto.recargar();
            }}
          />
          <Tarjeta>
            <h2 className="text-lg font-semibold text-neutral-900">Inventario</h2>
            <p className="mt-1 text-sm text-neutral-700">
              Ahora: {ESTADOS_PRODUCTO[datos.estado]}
              {datos.stock === null ? '' : `, ${numero(datos.stock)} unidades`}.
            </p>
            <div className="mt-4 max-w-2xl">
              <FormularioInventario
                producto={datos}
                completo
                alGuardar={() => {
                  setMensaje({ texto: 'Inventario guardado.', tono: 'exito' });
                  producto.recargar();
                }}
              />
            </div>
          </Tarjeta>
          <Precios
            producto={datos}
            alCambiar={(texto) => {
              setMensaje({ texto, tono: 'exito' });
              producto.recargar();
            }}
          />
          {/* Se vuelve a pedir cuando el producto cambia (un cambio de inventario deja otro). */}
          <Movimientos key={datos.updatedAt} id={datos.id} />
          <Tarjeta>
            <h2 className="text-lg font-semibold text-neutral-900">Imágenes y paquetes</h2>
            <p className="mt-1 text-sm text-neutral-700">
              {datos.imagenes.length === 0
                ? 'No tiene imágenes.'
                : `${numero(datos.imagenes.length)} ${datos.imagenes.length === 1 ? 'imagen' : 'imágenes'}.`}{' '}
              {datos.paquetes.length === 0
                ? 'No está en ningún paquete.'
                : `Está en: ${datos.paquetes.map((paquete) => paquete.nombre).join(', ')}.`}
            </p>
            <p className="mt-1 text-sm text-neutral-700">
              Las imágenes y los paquetes se administran en una entrega siguiente del panel.
            </p>
          </Tarjeta>
        </>
      )}
    </div>
  );
}

type CampoCatalogo =
  | 'referencia'
  | 'nombre'
  | 'codigo'
  | 'familia'
  | 'tipo'
  | 'categoriaId'
  | 'descripcion'
  | 'activo';

type ValoresCatalogo = {
  referencia: string;
  nombre: string;
  codigo: string;
  familia: string;
  tipo: TipoProducto;
  categoriaId: string;
  descripcion: string;
  activo: boolean;
};

/** El valor que se envía: texto recortado, y `null` para el código o el modelo vacíos. */
function normalizar(campo: CampoCatalogo, valor: string | boolean): string | boolean | null {
  if (typeof valor !== 'string') return valor;
  const recortado = valor.trim();
  return (campo === 'codigo' || campo === 'familia') && recortado === '' ? null : recortado;
}

/**
 * Datos del catálogo (`PATCH productos/:id`): solo se envía lo que cambió. Al guardar el
 * inventario no se pierde lo que se estaba escribiendo aquí (`useValores`).
 */
function DatosCatalogo({
  producto,
  alGuardar,
}: {
  producto: ProductoDetalle;
  alGuardar: (mensaje: string) => void;
}) {
  const { pedir } = useSesion();
  const categorias = useConsulta<{ filas: Categoria[] }>('categorias');
  const inicial: ValoresCatalogo = {
    referencia: producto.referencia,
    nombre: producto.nombre,
    codigo: producto.codigo ?? '',
    familia: producto.familia ?? '',
    tipo: producto.tipo,
    categoriaId: producto.categoryId,
    descripcion: producto.descripcion,
    activo: producto.activo,
  };
  const { valores, cambiar, marcarGuardado } = useValores(inicial, producto.updatedAt);
  const [errores, setErrores] = useState<Partial<Record<CampoCatalogo, string>>>({});
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const { ocupado, ejecutar } = useEnvio();
  const formulario = useRef<HTMLFormElement>(null);

  function enfocarError(campos: string[]) {
    const primero = campos[0];
    if (!primero) return;
    formulario.current?.querySelector<HTMLElement>(`[name="${primero}"]`)?.focus();
  }

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    void ejecutar(async () => {
      setMensaje(null);
      const locales: Partial<Record<CampoCatalogo, string>> = {};
      if (!valores.referencia.trim()) locales.referencia = 'Escriba la referencia.';
      if (!valores.nombre.trim()) locales.nombre = 'Escriba el nombre.';
      if (!valores.descripcion.trim()) locales.descripcion = 'Escriba la descripción.';
      setErrores(locales);
      if (Object.keys(locales).length > 0) {
        setMensaje({ texto: 'Revise los campos marcados.', tono: 'error' });
        enfocarError(Object.keys(locales));
        return;
      }
      // Se compara lo que se enviaría: un espacio de más no es un cambio.
      const cambios: Record<string, unknown> = {};
      for (const campo of Object.keys(inicial) as CampoCatalogo[]) {
        const valor = normalizar(campo, valores[campo]);
        if (valor !== normalizar(campo, inicial[campo])) cambios[campo] = valor;
      }
      if (Object.keys(cambios).length === 0) {
        setMensaje({ texto: 'No hay cambios que guardar.', tono: 'info' });
        return;
      }
      try {
        await pedir(`productos/${segmento(producto.id)}`, { metodo: 'PATCH', cuerpo: cambios });
        marcarGuardado();
        alGuardar('Datos del producto guardados.');
      } catch (error) {
        const porCampo = erroresPorCampo(error);
        setErrores(porCampo);
        setMensaje(
          Object.keys(porCampo).length > 0
            ? { texto: 'Revise los campos marcados.', tono: 'error' }
            : resultadoDeError(error),
        );
        enfocarError(Object.keys(porCampo));
      }
    });
  }

  const atributos = producto.atributos;
  const caracteristicas = Array.isArray(atributos['caracteristicas'])
    ? (atributos['caracteristicas'] as unknown[]).filter((c): c is string => typeof c === 'string')
    : [];

  return (
    <Tarjeta>
      <h2 className="text-lg font-semibold text-neutral-900">Datos del catálogo</h2>
      <form ref={formulario} onSubmit={enviar} noValidate className="mt-4 flex flex-col gap-4">
        <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Campo
            etiqueta="Referencia"
            name="referencia"
            maxLength={150}
            value={valores.referencia}
            onChange={(e) => cambiar('referencia', e.target.value)}
            error={errores.referencia ?? null}
          />
          <Campo
            etiqueta="Nombre"
            name="nombre"
            maxLength={200}
            value={valores.nombre}
            onChange={(e) => cambiar('nombre', e.target.value)}
            error={errores.nombre ?? null}
          />
          <Campo
            etiqueta="Código (opcional)"
            name="codigo"
            maxLength={50}
            autoComplete="off"
            value={valores.codigo}
            onChange={(e) => cambiar('codigo', e.target.value)}
            ayuda="Vacío si el producto no tiene código."
            error={errores.codigo ?? null}
          />
          <Campo
            etiqueta="Modelo (opcional)"
            name="familia"
            maxLength={100}
            value={valores.familia}
            onChange={(e) => cambiar('familia', e.target.value)}
            error={errores.familia ?? null}
          />
          <Selector
            etiqueta="Tipo"
            name="tipo"
            opciones={Object.entries(TIPOS_PRODUCTO)}
            value={valores.tipo}
            onChange={(e) => cambiar('tipo', e.target.value as TipoProducto)}
            error={errores.tipo ?? null}
          />
          <Selector
            etiqueta="Categoría"
            name="categoriaId"
            opciones={
              categorias.datos
                ? categorias.datos.filas.map((c) => [c.id, c.nombre] as const)
                : [[producto.categoria.id, producto.categoria.nombre] as const]
            }
            value={valores.categoriaId}
            onChange={(e) => cambiar('categoriaId', e.target.value)}
            error={errores.categoriaId ?? null}
          />
          <div className="sm:col-span-2">
            <AreaTexto
              etiqueta="Descripción"
              name="descripcion"
              maxLength={2000}
              value={valores.descripcion}
              onChange={(e) => cambiar('descripcion', e.target.value)}
              error={errores.descripcion ?? null}
            />
          </div>
          <div className="sm:col-span-2">
            <Casilla
              etiqueta="Visible para clientes y para la IA"
              name="activo"
              checked={valores.activo}
              onChange={(e) => cambiar('activo', e.target.checked)}
              error={errores.activo ?? null}
            />
          </div>
        </div>
        <div>
          <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
            Guardar datos
          </Boton>
        </div>
      </form>
      <dl className="mt-6 grid gap-3 border-t border-neutral-200 pt-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="font-medium text-neutral-900">Otros nombres (alias)</dt>
          <dd className="text-neutral-700">
            {producto.alias.length > 0 ? producto.alias.join(' · ') : 'Ninguno.'}
          </dd>
        </div>
        <div>
          <dt className="font-medium text-neutral-900">Características</dt>
          <dd className="text-neutral-700">
            {caracteristicas.length > 0 ? caracteristicas.join(' · ') : 'Ninguna.'}
          </dd>
        </div>
      </dl>
      <p className="mt-2 text-sm text-neutral-700">
        Los alias y las características se editan en una entrega siguiente del panel.
      </p>
    </Tarjeta>
  );
}

/** Precio del producto en cada lista, editable en la tabla. */
function Precios({
  producto,
  alCambiar,
}: {
  producto: ProductoDetalle;
  alCambiar: (mensaje: string) => void;
}) {
  const listas = useConsulta<{ filas: Lista[] }>('listas');
  return (
    <Tarjeta>
      <h2 className="text-lg font-semibold text-neutral-900">Precios por lista</h2>
      <p className="mt-1 text-sm text-neutral-700">En pesos, sin IVA.</p>
      <div className="mt-4">
        {listas.error ? (
          <ErrorCarga mensaje={listas.error} alReintentar={listas.recargar} />
        ) : !listas.datos ? (
          <p className="text-neutral-700">Cargando listas…</p>
        ) : (
          <Tabla titulo={`Precios de ${producto.referencia}`}>
            <Encabezado>
              <th scope="col" className={TH}>
                Lista
              </th>
              <th scope="col" className={`${TH} text-right`}>
                Precio sin IVA
              </th>
            </Encabezado>
            <tbody>
              {listas.datos.filas.map((lista) => {
                const actual = producto.precios.find((p) => p.lista.id === lista.id);
                return (
                  <tr key={lista.id} className={FILA}>
                    <th scope="row" className={`${TD} text-left font-normal`}>
                      Lista {lista.numero}
                      <span className="block text-neutral-700">{lista.nombre}</span>
                    </th>
                    <td className={`${TD} text-right`}>
                      <EditorPrecio
                        descripcion={`${producto.referencia} en la lista ${lista.numero}`}
                        precio={actual?.precio ?? null}
                        ruta={`listas/${segmento(lista.id)}/productos/${segmento(producto.id)}`}
                        alCambiar={(_, mensaje) => alCambiar(mensaje)}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Tabla>
        )}
      </div>
    </Tarjeta>
  );
}

const MOVIMIENTOS_POR_PAGINA = 20;

/** Historial de stock del producto, del más reciente al más antiguo. */
function Movimientos({ id }: { id: string }) {
  const [pagina, setPagina] = useState(1);
  const movimientos = useConsulta<Pagina<Movimiento>>(
    `productos/${segmento(id)}/movimientos?pagina=${pagina}&porPagina=${MOVIMIENTOS_POR_PAGINA}`,
  );
  const datos = movimientos.datos;
  const paginas = datos ? Math.max(1, Math.ceil(datos.total / MOVIMIENTOS_POR_PAGINA)) : 1;
  return (
    <Tarjeta>
      <h2 className="text-lg font-semibold text-neutral-900">Movimientos de stock</h2>
      <div className="mt-4 flex flex-col gap-3">
        {movimientos.error ? (
          <ErrorCarga mensaje={movimientos.error} alReintentar={movimientos.recargar} />
        ) : null}
        {!datos ? (
          movimientos.error ? null : (
            <p className="text-neutral-700">Cargando movimientos…</p>
          )
        ) : datos.total === 0 ? (
          <p className="text-neutral-700">Aún no hay movimientos.</p>
        ) : (
          <>
            <Tabla titulo="Movimientos de stock" ocupada={movimientos.cargando}>
              <Encabezado>
                <th scope="col" className={TH}>
                  Fecha
                </th>
                <th scope="col" className={`${TH} text-right`}>
                  Cambio
                </th>
                <th scope="col" className={TH}>
                  Motivo
                </th>
                <th scope="col" className={TH}>
                  Hecho por
                </th>
              </Encabezado>
              <tbody>
                {datos.filas.map((fila) => (
                  <tr key={fila.id} className={FILA}>
                    <th scope="row" className={`${TD} text-left font-normal whitespace-nowrap`}>
                      {fechaHora(fila.createdAt)}
                    </th>
                    <td className={`${TD} text-right tabular-nums`}>
                      {fila.delta > 0 ? `+${numero(fila.delta)}` : numero(fila.delta)}
                    </td>
                    <td className={TD}>{fila.motivo || <SinDato texto="Sin motivo" />}</td>
                    <td className={TD}>
                      {fila.actor?.nombre ??
                        (fila.importJobId ? 'Importación de Excel' : <SinDato texto="Sin dato" />)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Tabla>
            {paginas > 1 ? (
              <div className="flex flex-wrap items-center gap-3">
                <Boton
                  variante="secundario"
                  aria-disabled={pagina <= 1 || undefined}
                  onClick={() => setPagina((p) => Math.max(1, p - 1))}
                >
                  Más recientes
                </Boton>
                <p className="text-sm text-neutral-700" aria-live="polite">
                  Página {numero(pagina)} de {numero(paginas)}
                </p>
                <Boton
                  variante="secundario"
                  aria-disabled={pagina >= paginas || undefined}
                  onClick={() => setPagina((p) => Math.min(paginas, p + 1))}
                >
                  Más antiguos
                </Boton>
              </div>
            ) : null}
          </>
        )}
      </div>
    </Tarjeta>
  );
}
