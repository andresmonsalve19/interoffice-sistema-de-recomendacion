'use client';

import { useParams, useRouter } from 'next/navigation';
import { type FormEvent, useRef, useState } from 'react';
import { Dialogo } from '../../../../componentes/dialogo';
import { useEliminarProducto } from '../../../../componentes/eliminar-producto';
import { FotoGrande, urlImagen } from '../../../../componentes/foto-producto';
import { FormularioInventario } from '../../../../componentes/formulario-inventario';
import { Seccion } from '../../../../componentes/pagina';
import { EnlaceRegreso } from '../../../../componentes/regreso';
import {
  Encabezado,
  ErrorCarga,
  Etiqueta,
  FILA,
  SinDato,
  TD,
  TH,
  TH_NUM,
  Tabla,
} from '../../../../componentes/tabla';
import {
  AreaTexto,
  AYUDA,
  Boton,
  Campo,
  Casilla,
  RegionMensaje,
  Selector,
} from '../../../../componentes/ui';
import { segmento } from '../../../../lib/api';
import {
  aliasDe,
  type Categoria,
  conIva,
  enteroDe,
  ESTADOS_PRODUCTO,
  type EstadoProducto,
  fechaHora,
  type Lista,
  type Movimiento,
  numero,
  type Pagina,
  pesos,
  problemaPrecio,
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

/** Diseño: `chip ok` disponible, `chip er` agotado y `chip av` los demás. */
const TONO_ESTADO = {
  DISPONIBLE: 'bien',
  AGOTADO: 'error',
  PROXIMAMENTE: 'alerta',
  NO_APLICA: 'alerta',
} as const satisfies Record<EstadoProducto, string>;

/** Tipos de imagen que acepta la API (se recodifican a WebP). */
const TIPOS_IMAGEN = 'image/jpeg,image/png,image/webp';

export default function PaginaProducto() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const valido = esUuid(id);
  const producto = useConsulta<ProductoDetalle>(valido ? `productos/${segmento(id)}` : null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  useTitulo(producto.datos?.referencia ?? null, 'Productos');

  const eliminar = useEliminarProducto({
    alEliminar: () => router.push('/productos'),
    alOcultar: (eliminado) => {
      setMensaje({
        texto: `${eliminado.referencia} quedó oculto: ya no se ve en el asesor. Queda en la auditoría.`,
        tono: 'exito',
      });
      producto.recargar();
    },
  });

  const avisar = (texto: string) => {
    setMensaje({ texto, tono: 'exito' });
    producto.recargar();
  };

  if (!valido) {
    return (
      <div className="flex flex-col gap-[18px]">
        <EnlaceRegreso href="/productos" destino="Productos" />
        <h1 className="text-[28px] leading-tight font-bold text-indigo">Producto no encontrado</h1>
        <p className="text-suave">La dirección no corresponde a un producto.</p>
      </div>
    );
  }

  const datos = producto.datos;
  return (
    // Diseño de la ficha: 24 px arriba, no 28 como las demás páginas.
    <div className="-mt-1 flex flex-col gap-[18px]">
      <EnlaceRegreso href="/productos" destino="Productos" />
      {producto.error && !datos ? (
        <>
          <h1 className="text-[28px] leading-tight font-bold text-indigo">Producto</h1>
          <ErrorCarga mensaje={producto.error} alReintentar={producto.recargar} />
        </>
      ) : null}
      {producto.error && datos ? (
        <ErrorCarga mensaje={producto.error} alReintentar={producto.recargar} desactualizado />
      ) : null}
      {!datos ? (
        producto.error ? null : (
          <p role="status" className="text-suave">
            Cargando producto…
          </p>
        )
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-[28px] leading-tight font-bold text-indigo">{datos.referencia}</h1>
            <Etiqueta tono={TONO_ESTADO[datos.estado]}>{ESTADOS_PRODUCTO[datos.estado]}</Etiqueta>
            {datos.activo ? <Etiqueta tono="bien">Visible</Etiqueta> : <Etiqueta>Oculto</Etiqueta>}
            {datos.esPrueba ? <Etiqueta>Dato de prueba</Etiqueta> : null}
          </div>
          <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />
          {eliminar.dialogo}

          <div className="flex flex-wrap items-start gap-[18px]">
            <div className="flex min-w-0 flex-[3_1_460px] flex-col gap-[18px]">
              <DatosCatalogo
                producto={datos}
                alGuardar={() => avisar('Datos del producto guardados. Quedan en la auditoría.')}
              />
              <Precios
                producto={datos}
                alGuardar={() => avisar('Precios guardados. Quedan en la auditoría.')}
              />
              {/* Se vuelve a pedir cuando el producto cambia (un cambio de inventario deja otro). */}
              <Movimientos key={datos.updatedAt} id={datos.id} />
            </div>

            <div className="flex min-w-0 flex-[2_1_320px] flex-col gap-[18px]">
              <Seccion titulo="Inventario">
                <p className={AYUDA}>
                  Ahora: {ESTADOS_PRODUCTO[datos.estado]}
                  {datos.stock === null ? '' : `, ${numero(datos.stock)} unidades`}.
                </p>
                <FormularioInventario
                  key={datos.updatedAt}
                  producto={datos}
                  completo
                  alGuardar={() => avisar('Inventario guardado. Queda en la auditoría.')}
                />
              </Seccion>
              <Imagenes producto={datos} alCambiar={avisar} />
              <Seccion titulo="Eliminar el producto">
                <p className={AYUDA}>
                  Solo se puede eliminar un producto que nunca se cotizó ni está en un paquete. Si
                  ya se cotizó, ocúltelo: deja de verse en el asesor y las cotizaciones viejas
                  quedan intactas.
                </p>
                <div>
                  <Boton
                    variante="peligro"
                    onClick={() => {
                      setMensaje(null);
                      eliminar.pedir(datos).catch((fallo: unknown) => {
                        setMensaje(resultadoDeError(fallo));
                      });
                    }}
                  >
                    Eliminar producto…
                  </Boton>
                </div>
              </Seccion>
            </div>
          </div>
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
  | 'alias'
  | 'activo';

type ValoresCatalogo = {
  referencia: string;
  nombre: string;
  codigo: string;
  familia: string;
  tipo: TipoProducto;
  categoriaId: string;
  descripcion: string;
  alias: string;
  activo: boolean;
};

/** El valor que se envía: texto recortado, `null` para el código o el modelo vacíos. */
function normalizar(campo: CampoCatalogo, valor: string | boolean): unknown {
  if (typeof valor !== 'string') return valor;
  if (campo === 'alias') return aliasDe(valor);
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
  alGuardar: () => void;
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
    alias: producto.alias.join(', '),
    activo: producto.activo,
  };
  const { valores, cambiar, marcarGuardado } = useValores(inicial, producto.updatedAt);
  const [errores, setErrores] = useState<Partial<Record<CampoCatalogo, string>>>({});
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const { ocupado, ejecutar } = useEnvio();
  const formulario = useRef<HTMLFormElement>(null);

  const atributos = producto.atributos;
  const caracteristicas = Array.isArray(atributos['caracteristicas'])
    ? (atributos['caracteristicas'] as unknown[]).filter((c): c is string => typeof c === 'string')
    : [];

  function enfocarError(campos: string[]) {
    const primero = campos[0];
    if (!primero) return;
    requestAnimationFrame(() =>
      formulario.current?.querySelector<HTMLElement>(`[name="${primero}"]`)?.focus(),
    );
  }

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    void ejecutar(async () => {
      setMensaje(null);
      const locales: Partial<Record<CampoCatalogo, string>> = {};
      if (!valores.referencia.trim()) locales.referencia = 'Escriba la referencia.';
      if (!valores.nombre.trim()) locales.nombre = 'Escriba el nombre.';
      if (!valores.descripcion.trim()) locales.descripcion = 'Escriba la descripción.';
      const alias = aliasDe(valores.alias);
      if (alias.length > 20) locales.alias = 'Escriba como máximo 20 nombres.';
      else if (alias.some((a) => a.length > 100)) {
        locales.alias = 'Cada nombre tiene como máximo 100 caracteres.';
      }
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
        if (JSON.stringify(valor) !== JSON.stringify(normalizar(campo, inicial[campo]))) {
          cambios[campo] = valor;
        }
      }
      if (Object.keys(cambios).length === 0) {
        setMensaje({ texto: 'No hay cambios que guardar.', tono: 'info' });
        return;
      }
      try {
        await pedir(`productos/${segmento(producto.id)}`, { metodo: 'PATCH', cuerpo: cambios });
        marcarGuardado();
        alGuardar();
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

  return (
    <form ref={formulario} onSubmit={enviar} noValidate aria-labelledby="titulo-catalogo">
      <Seccion>
        <h2 id="titulo-catalogo" className="text-[19px] leading-snug font-bold text-tinta">
          Datos del catálogo
        </h2>
        <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
        <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3.5">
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
        </div>
        <AreaTexto
          etiqueta="Descripción"
          name="descripcion"
          rows={3}
          maxLength={2000}
          value={valores.descripcion}
          onChange={(e) => cambiar('descripcion', e.target.value)}
          error={errores.descripcion ?? null}
        />
        <Campo
          etiqueta="Otros nombres (alias)"
          name="alias"
          autoComplete="off"
          value={valores.alias}
          onChange={(e) => cambiar('alias', e.target.value)}
          ayuda="Separados por comas. La IA los usa para encontrar el producto."
          error={errores.alias ?? null}
        />
        {caracteristicas.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <p className="text-sm font-semibold text-tinta">Características</p>
            <ul className="flex flex-wrap gap-1.5">
              {caracteristicas.map((caracteristica) => (
                <li key={caracteristica}>
                  <Etiqueta>{caracteristica}</Etiqueta>
                </li>
              ))}
            </ul>
            <p className={AYUDA}>Vienen del Excel del catálogo.</p>
          </div>
        ) : null}
        <Casilla
          etiqueta="Visible para clientes y para la IA"
          name="activo"
          checked={valores.activo}
          onChange={(e) => cambiar('activo', e.target.checked)}
          error={errores.activo ?? null}
        />
        <div>
          <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
            Guardar
          </Boton>
        </div>
      </Seccion>
    </form>
  );
}

/** Precio del producto en cada lista, sin IVA y con IVA de referencia, y «Cambiar precios». */
function Precios({ producto, alGuardar }: { producto: ProductoDetalle; alGuardar: () => void }) {
  const listas = useConsulta<{ filas: Lista[] }>('listas');
  const [editor, setEditor] = useState({ abierto: false, vez: 0 });
  const precioDe = (lista: Lista) =>
    producto.precios.find((p) => p.lista.id === lista.id)?.precio ?? null;

  return (
    <Seccion
      titulo="Precios por lista"
      acciones={
        <Boton
          variante="secundario"
          tamano="chico"
          aria-disabled={!listas.datos || undefined}
          onClick={() => {
            if (listas.datos) setEditor((e) => ({ abierto: true, vez: e.vez + 1 }));
          }}
        >
          Cambiar precios
        </Boton>
      }
    >
      <p className={AYUDA}>
        En pesos. El IVA del 19 % se suma aparte; la columna «Con IVA» es solo de referencia.
      </p>
      {listas.error ? (
        <ErrorCarga mensaje={listas.error} alReintentar={listas.recargar} />
      ) : !listas.datos ? (
        <p className="text-suave">Cargando listas…</p>
      ) : (
        <>
          <Tabla titulo={`Precios de ${producto.referencia}`}>
            <Encabezado>
              <th scope="col" className={`${TH} w-[44%]`}>
                Lista
              </th>
              <th scope="col" className={`${TH_NUM} w-[28%]`}>
                Sin IVA
              </th>
              <th scope="col" className={`${TH_NUM} w-[28%]`}>
                Con IVA
              </th>
            </Encabezado>
            <tbody>
              {listas.datos.filas.map((lista) => {
                const precio = precioDe(lista);
                return (
                  <tr key={lista.id} className={FILA}>
                    <th scope="row" className={`${TD} text-left font-semibold`}>
                      Lista {lista.numero}
                      <span className="block text-[13px] font-normal text-suave">
                        {lista.nombre}
                      </span>
                    </th>
                    <td className={`${TD} cifra text-right font-bold`}>
                      {precio === null ? <SinDato texto="Sin precio" /> : pesos(precio)}
                    </td>
                    <td className={`${TD} cifra text-right text-suave!`}>
                      {precio === null ? <SinDato texto="Sin precio" /> : pesos(conIva(precio))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Tabla>
          <EditorPrecios
            key={editor.vez}
            abierto={editor.abierto}
            producto={producto}
            listas={listas.datos.filas}
            precioDe={precioDe}
            alCerrar={() => setEditor((e) => ({ ...e, abierto: false }))}
            alGuardar={() => {
              setEditor((e) => ({ ...e, abierto: false }));
              alGuardar();
            }}
          />
        </>
      )}
    </Seccion>
  );
}

/**
 * Diálogo «Precios de …» (diseño de PanelProducto): un campo por lista con el precio con IVA y el
 * de antes, y lo que pasa al guardar. Guarda todas las listas juntas (`PUT productos/:id/precios`).
 * Un campo vacío de una lista sin precio no se envía; quitar un precio va en el detalle de la lista.
 */
function EditorPrecios({
  abierto,
  producto,
  listas,
  precioDe,
  alCerrar,
  alGuardar,
}: {
  abierto: boolean;
  producto: ProductoDetalle;
  listas: readonly Lista[];
  precioDe: (lista: Lista) => number | null;
  alCerrar: () => void;
  alGuardar: () => void;
}) {
  const { pedir } = useSesion();
  const [textos, setTextos] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      listas.map((lista) => {
        const precio = precioDe(lista);
        return [lista.id, precio === null ? '' : String(precio)];
      }),
    ),
  );
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [mensaje, setMensaje] = useState<string | null>(null);
  const { ocupado, ejecutar } = useEnvio();
  const cuerpo = useRef<HTMLDivElement>(null);

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    void ejecutar(async () => {
      setMensaje(null);
      const locales: Record<string, string> = {};
      const precios: { listaId: string; precio: number }[] = [];
      for (const lista of listas) {
        const texto = (textos[lista.id] ?? '').trim();
        const antes = precioDe(lista);
        if (texto === '' && antes === null) continue;
        const valor = enteroDe(texto);
        const problema = problemaPrecio(valor);
        if (problema || valor === null) locales[lista.id] = problema ?? '';
        else if (valor !== antes) precios.push({ listaId: lista.id, precio: valor });
      }
      setErrores(locales);
      const primero = Object.keys(locales)[0];
      if (primero) {
        // Si el foco ya está en el campo con error, enfocarlo no anuncia nada: el aviso sí.
        setMensaje('Revise los precios marcados.');
        requestAnimationFrame(() =>
          cuerpo.current?.querySelector<HTMLElement>(`[name="precio-${primero}"]`)?.focus(),
        );
        return;
      }
      if (precios.length === 0) {
        alCerrar();
        return;
      }
      try {
        await pedir(`productos/${segmento(producto.id)}/precios`, {
          metodo: 'PUT',
          cuerpo: { precios },
        });
        alGuardar();
      } catch (error) {
        setMensaje(resultadoDeError(error).texto);
      }
    });
  }

  return (
    <Dialogo
      abierto={abierto}
      alCerrar={alCerrar}
      icono="editar"
      titulo={`Precios de ${producto.referencia}`}
      descripcion="En pesos, sin IVA y sin decimales."
      alEnviar={enviar}
      ocupado={ocupado}
      pie={
        <>
          <Boton variante="secundario" onClick={alCerrar} aria-disabled={ocupado || undefined}>
            Cancelar
          </Boton>
          <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
            Guardar precios
          </Boton>
        </>
      }
    >
      <div ref={cuerpo} className="contents">
        {listas.map((lista) => {
          const antes = precioDe(lista);
          const valor = enteroDe(textos[lista.id] ?? '');
          const idAyuda = `precio-${lista.id}-ayuda`;
          const idError = `precio-${lista.id}-error`;
          const error = errores[lista.id];
          return (
            <div key={lista.id} className="flex flex-col gap-1.5 border-b border-arena pb-3.5">
              <label htmlFor={`precio-${lista.id}`} className="text-sm font-semibold text-tinta">
                Lista {lista.numero} · {lista.nombre}
              </label>
              <input
                id={`precio-${lista.id}`}
                name={`precio-${lista.id}`}
                inputMode="numeric"
                autoComplete="off"
                value={textos[lista.id] ?? ''}
                onChange={(evento) =>
                  setTextos((anteriores) => ({ ...anteriores, [lista.id]: evento.target.value }))
                }
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${idAyuda} ${idError}` : idAyuda}
                className={`cifra min-h-[46px] w-full max-w-[260px] rounded-campo border-[1.5px] bg-white px-3 py-2.5 text-xl font-bold text-tinta focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-accion-osc ${
                  error ? 'border-error' : 'border-borde-campo'
                }`}
              />
              <p id={idAyuda} className={AYUDA}>
                Con IVA:{' '}
                <b className="cifra text-tinta">{valor === null ? '—' : pesos(conIva(valor))}</b> ·
                Antes: <span className="cifra">{antes === null ? 'sin precio' : pesos(antes)}</span>{' '}
                sin IVA
              </p>
              {error ? (
                <p id={idError} className="text-sm font-semibold text-error">
                  {error}
                </p>
              ) : null}
            </div>
          );
        })}
        <div className="rounded-lg border-l-4 border-indigo bg-lila px-4 py-3 text-sm text-tinta">
          <b>Al guardar</b>
          <ul className="mt-1.5 flex list-disc flex-col gap-1 pl-5">
            <li>El asesor usa el precio nuevo desde su siguiente respuesta.</li>
            <li>Productos y Listas de precios lo muestran de una vez.</li>
            <li>Las cotizaciones ya creadas conservan el precio con que se hicieron.</li>
            <li>Queda en la auditoría, con el precio anterior y el nuevo.</li>
          </ul>
        </div>
        <RegionMensaje mensaje={mensaje} />
      </div>
    </Dialogo>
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
    <Seccion titulo="Movimientos de stock">
      {movimientos.error ? (
        <ErrorCarga mensaje={movimientos.error} alReintentar={movimientos.recargar} />
      ) : null}
      {!datos ? (
        movimientos.error ? null : (
          <p className="text-suave">Cargando movimientos…</p>
        )
      ) : datos.total === 0 ? (
        <p className={AYUDA}>Aún no hay movimientos.</p>
      ) : (
        <>
          <Tabla titulo="Movimientos de stock" ocupada={movimientos.cargando}>
            <Encabezado>
              <th scope="col" className={`${TH} w-[24%]`}>
                Fecha
              </th>
              <th scope="col" className={`${TH_NUM} w-[14%]`}>
                Cambio
              </th>
              <th scope="col" className={`${TH} w-[34%]`}>
                Motivo
              </th>
              <th scope="col" className={`${TH} w-[28%]`}>
                Hecho por
              </th>
            </Encabezado>
            <tbody>
              {datos.filas.map((fila) => (
                <tr key={fila.id} className={FILA}>
                  <th scope="row" className={`${TD} cifra text-left font-normal whitespace-nowrap`}>
                    {fechaHora(fila.createdAt)}
                  </th>
                  <td
                    className={`${TD} cifra text-right font-semibold ${
                      fila.delta < 0 ? 'text-error!' : 'text-ok!'
                    }`}
                  >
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
                tamano="chico"
                aria-disabled={pagina <= 1 || undefined}
                onClick={() => setPagina((p) => Math.max(1, p - 1))}
              >
                Más recientes
              </Boton>
              <p className="text-sm text-suave" aria-live="polite">
                Página {numero(pagina)} de {numero(paginas)}
              </p>
              <Boton
                variante="secundario"
                tamano="chico"
                aria-disabled={pagina >= paginas || undefined}
                onClick={() => setPagina((p) => Math.min(paginas, p + 1))}
              >
                Más antiguos
              </Boton>
            </div>
          ) : null}
        </>
      )}
    </Seccion>
  );
}

type Imagen = ProductoDetalle['imagenes'][number];

/**
 * Imágenes y paquetes (diseño de PanelProducto). La principal va grande, con «Cambiar la imagen»
 * (la reemplaza: `POST …/imagenes?reemplaza=`) y «Agregar otra». Las demás, en miniaturas debajo,
 * cada una con «Hacer principal» y «Quitar» (context/12 B94).
 */
function Imagenes({
  producto,
  alCambiar,
}: {
  producto: ProductoDetalle;
  alCambiar: (mensaje: string) => void;
}) {
  const { pedir } = useSesion();
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const [quitando, setQuitando] = useState<Imagen | null>(null);
  const { ocupado, ejecutar } = useEnvio();
  const archivo = useRef<HTMLInputElement>(null);
  const modo = useRef<'cambiar' | 'agregar'>('agregar');
  const [subiendo, setSubiendo] = useState<'cambiar' | 'agregar' | null>(null);
  // Tras quitar una miniatura o hacerla principal, su botón desaparece: el foco va a estos.
  const botones = useRef<HTMLDivElement>(null);
  const enfocarBotones = () =>
    requestAnimationFrame(() => botones.current?.querySelector<HTMLElement>('button')?.focus());
  const [principal, ...otras] = producto.imagenes;
  const base = `productos/${segmento(producto.id)}/imagenes`;

  function elegir(nuevoModo: 'cambiar' | 'agregar') {
    modo.current = nuevoModo;
    if (archivo.current) {
      archivo.current.value = '';
      archivo.current.click();
    }
  }

  function subir(elegido: File) {
    void ejecutar(async () => {
      setSubiendo(modo.current);
      setMensaje({ texto: 'Subiendo la imagen…', tono: 'info' });
      const reemplaza = modo.current === 'cambiar' && principal ? principal : null;
      try {
        await pedir(reemplaza ? `${base}?reemplaza=${segmento(reemplaza.id)}` : base, {
          metodo: 'POST',
          archivo: { datos: elegido, tipo: elegido.type },
        });
        setMensaje(null);
        alCambiar(reemplaza ? 'Imagen principal cambiada.' : 'Imagen agregada.');
      } catch (error) {
        setMensaje(resultadoDeError(error));
      } finally {
        setSubiendo(null);
      }
    });
  }

  function hacerPrincipal(imagen: Imagen) {
    void ejecutar(async () => {
      setMensaje(null);
      try {
        await pedir(`${base}/${segmento(imagen.id)}/principal`, { metodo: 'POST' });
        alCambiar('Imagen principal cambiada.');
        enfocarBotones();
      } catch (error) {
        setMensaje(resultadoDeError(error));
      }
    });
  }

  function quitar(imagen: Imagen) {
    void ejecutar(async () => {
      try {
        await pedir(`${base}/${segmento(imagen.id)}`, { metodo: 'DELETE' });
        setQuitando(null);
        alCambiar('Imagen quitada.');
        enfocarBotones();
      } catch (error) {
        setQuitando(null);
        setMensaje(resultadoDeError(error));
      }
    });
  }

  return (
    <Seccion titulo="Imágenes y paquetes">
      {principal ? (
        <FotoGrande ruta={principal.path} alt={principal.alt ?? producto.referencia} />
      ) : (
        <div className="flex h-[220px] items-center justify-center rounded-xl border border-dashed border-filete bg-sol text-sm text-suave">
          Sin imagen todavía.
        </div>
      )}
      <p className={AYUDA}>
        Imagen principal. JPG, PNG o WebP de hasta 5 MB; se revisa y se guarda en WebP de hasta 1600
        px, sin metadatos.
      </p>
      <input
        ref={archivo}
        type="file"
        accept={TIPOS_IMAGEN}
        hidden
        tabIndex={-1}
        aria-hidden="true"
        onChange={(evento) => {
          const elegido = evento.target.files?.[0];
          if (elegido) subir(elegido);
        }}
      />
      <div ref={botones} className="flex flex-wrap gap-2">
        {principal ? (
          <>
            <Boton
              variante="secundario"
              tamano="chico"
              ocupado={ocupado}
              {...(subiendo === 'cambiar' ? { textoOcupado: 'Subiendo…' } : {})}
              onClick={() => elegir('cambiar')}
            >
              Cambiar la imagen
            </Boton>
            <Boton
              variante="suave"
              tamano="chico"
              ocupado={ocupado}
              {...(subiendo === 'agregar' ? { textoOcupado: 'Subiendo…' } : {})}
              onClick={() => elegir('agregar')}
            >
              Agregar otra
            </Boton>
          </>
        ) : (
          <Boton
            variante="secundario"
            tamano="chico"
            ocupado={ocupado}
            textoOcupado="Subiendo…"
            onClick={() => elegir('agregar')}
          >
            Subir la imagen
          </Boton>
        )}
      </div>
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      {otras.length > 0 ? (
        <ul aria-label="Otras imágenes" className="flex flex-wrap gap-3">
          {otras.map((imagen, indice) => (
            <li key={imagen.id} className="flex w-[124px] flex-col gap-1.5">
              <span className="flex h-[88px] items-end justify-center overflow-hidden rounded-lg border border-filete bg-[linear-gradient(180deg,#fff_0_60%,var(--color-arena)_60%)]">
                {/* eslint-disable-next-line @next/next/no-img-element -- viene de /admin-api con la sesión. */}
                <img
                  src={urlImagen(imagen.path)}
                  alt={`Imagen ${indice + 2} de ${producto.referencia}`}
                  loading="lazy"
                  decoding="async"
                  className="h-[84px] w-auto mix-blend-multiply"
                />
              </span>
              <Boton
                variante="suave"
                tamano="chico"
                ocupado={ocupado}
                aria-label={`Hacer principal la imagen ${indice + 2}`}
                onClick={() => hacerPrincipal(imagen)}
              >
                Hacer principal
              </Boton>
              <Boton
                variante="suave"
                tamano="chico"
                aria-label={`Quitar la imagen ${indice + 2}`}
                onClick={() => setQuitando(imagen)}
              >
                Quitar
              </Boton>
            </li>
          ))}
        </ul>
      ) : null}
      <Dialogo
        abierto={quitando !== null}
        alCerrar={() => {
          if (!ocupado) setQuitando(null);
        }}
        tamano="chico"
        peligro
        icono="alerta"
        titulo="¿Quitar esta imagen?"
        descripcion="Deja de verse en el asesor. No se puede deshacer; queda en la auditoría."
        ocupado={ocupado}
        pie={
          <>
            <Boton
              variante="secundario"
              onClick={() => {
                if (!ocupado) setQuitando(null);
              }}
              aria-disabled={ocupado || undefined}
            >
              Cancelar
            </Boton>
            <Boton
              variante="peligro"
              ocupado={ocupado}
              textoOcupado="Quitando…"
              onClick={() => {
                if (quitando) quitar(quitando);
              }}
            >
              Quitar
            </Boton>
          </>
        }
      />
      <div className="flex flex-col gap-1.5 border-t border-filete pt-3">
        <h3 className="font-sans text-[15px] font-bold text-tinta">Paquetes que la incluyen</h3>
        {producto.paquetes.length === 0 ? (
          <p className={AYUDA}>Ninguno todavía.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {producto.paquetes.map((paquete) => (
              <li key={paquete.id}>{paquete.nombre}</li>
            ))}
          </ul>
        )}
      </div>
    </Seccion>
  );
}
