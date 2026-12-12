'use client';

import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useState } from 'react';
import { EditorPrecio } from '../../../../componentes/editor-precio';
import {
  BarraFiltros,
  ENLACE,
  Encabezado,
  ErrorCarga,
  FILA,
  Paginacion,
  SinDato,
  TD,
  TH,
  Tabla,
  valorDe,
} from '../../../../componentes/tabla';
import { Boton, Campo, RegionMensaje, Selector, Tarjeta } from '../../../../componentes/ui';
import { segmento } from '../../../../lib/api';
import { type Lista, numero, type Pagina, type PrecioFila } from '../../../../lib/catalogo';
import { useConsulta, useEnvio } from '../../../../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../../../../lib/errores';
import { consulta, esUuid, hayFiltros, leerFiltros, leerPagina } from '../../../../lib/filtros';
import { useSesion } from '../../../../lib/sesion';

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };

const POR_PAGINA = 50;
const DEFINICION = { q: 'texto', de: ['producto', 'paquete'] } as const;

export default function PaginaLista() {
  return (
    <Suspense fallback={<p className="text-neutral-700">Cargando lista…</p>}>
      <ListaDePrecios />
    </Suspense>
  );
}

function ListaDePrecios() {
  const { id } = useParams<{ id: string }>();
  const valido = esUuid(id);
  const lista = useConsulta<Lista>(valido ? `listas/${segmento(id)}` : null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);

  const volver = (
    <Link href="/listas" className={`text-sm ${ENLACE}`}>
      Volver a listas de precios
    </Link>
  );
  if (!valido) {
    return (
      <div className="flex flex-col gap-4">
        {volver}
        <h1 className="text-2xl font-semibold text-neutral-900">Lista no encontrada</h1>
        <p className="text-neutral-700">La dirección no corresponde a una lista de precios.</p>
      </div>
    );
  }
  const datos = lista.datos;
  return (
    <div className="flex flex-col gap-6">
      {volver}
      {lista.error && !datos ? (
        <>
          <h1 className="text-2xl font-semibold text-neutral-900">Lista de precios</h1>
          <ErrorCarga mensaje={lista.error} alReintentar={lista.recargar} />
        </>
      ) : null}
      {!datos ? (
        lista.error ? null : (
          <p role="status" className="text-neutral-700">
            Cargando lista…
          </p>
        )
      ) : (
        <>
          <div>
            <h1 className="text-2xl font-semibold text-neutral-900">
              Lista {datos.numero}: {datos.nombre}
            </h1>
            <p className="mt-1 text-neutral-700">
              {datos.esDefault
                ? 'Lista por defecto: la ve quien no está registrado.'
                : datos.requiereOtp
                  ? 'Pide un código enviado al correo del cliente.'
                  : 'No pide código.'}{' '}
              {numero(datos.precios)} precios · {numero(datos.clientes)} clientes.
            </p>
          </div>
          <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />
          <DatosLista
            key={JSON.stringify([datos.nombre, datos.descripcion, datos.vigencia])}
            lista={datos}
            alGuardar={() => {
              setMensaje({ texto: 'Datos de la lista guardados.', tono: 'exito' });
              lista.recargar();
            }}
          />
          <Precios
            lista={datos}
            alCambiar={(texto) => {
              setMensaje({ texto, tono: 'exito' });
              lista.recargar();
            }}
          />
        </>
      )}
    </div>
  );
}

/** Nombre, descripción y vigencia (`PATCH listas/:id`). El número y el acceso no cambian aquí. */
function DatosLista({ lista, alGuardar }: { lista: Lista; alGuardar: () => void }) {
  const { pedir } = useSesion();
  const [nombre, setNombre] = useState(lista.nombre);
  const [descripcion, setDescripcion] = useState(lista.descripcion ?? '');
  const [vigencia, setVigencia] = useState(lista.vigencia ?? '');
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const { ocupado, ejecutar } = useEnvio();

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const formulario = evento.currentTarget;
    void ejecutar(async () => {
      setMensaje(null);
      if (!nombre.trim()) {
        setErrores({ nombre: 'Escriba el nombre de la lista.' });
        formulario.querySelector<HTMLElement>('[name="nombre"]')?.focus();
        return;
      }
      setErrores({});
      const cambios: Record<string, string | null> = {};
      if (nombre.trim() !== lista.nombre) cambios['nombre'] = nombre.trim();
      if ((descripcion.trim() || null) !== lista.descripcion) {
        cambios['descripcion'] = descripcion.trim() || null;
      }
      if ((vigencia.trim() || null) !== lista.vigencia)
        cambios['vigencia'] = vigencia.trim() || null;
      if (Object.keys(cambios).length === 0) {
        setMensaje({ texto: 'No hay cambios que guardar.', tono: 'info' });
        return;
      }
      try {
        await pedir(`listas/${segmento(lista.id)}`, { metodo: 'PATCH', cuerpo: cambios });
        alGuardar();
      } catch (error) {
        const porCampo = erroresPorCampo(error);
        setErrores(porCampo);
        setMensaje(
          Object.keys(porCampo).length > 0
            ? { texto: 'Revise los campos marcados.', tono: 'error' }
            : resultadoDeError(error),
        );
      }
    });
  }

  return (
    <Tarjeta>
      <h2 className="text-lg font-semibold text-neutral-900">Datos de la lista</h2>
      <form onSubmit={enviar} noValidate className="mt-4 flex max-w-2xl flex-col gap-4">
        <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
        <Campo
          etiqueta="Nombre"
          name="nombre"
          maxLength={100}
          value={nombre}
          onChange={(e) => setNombre(e.target.value)}
          error={errores['nombre'] ?? null}
        />
        <Campo
          etiqueta="Descripción (opcional)"
          name="descripcion"
          maxLength={300}
          value={descripcion}
          onChange={(e) => setDescripcion(e.target.value)}
          error={errores['descripcion'] ?? null}
        />
        <Campo
          etiqueta="Vigencia (opcional)"
          name="vigencia"
          maxLength={50}
          value={vigencia}
          onChange={(e) => setVigencia(e.target.value)}
          ayuda="Como viene en el Excel, p. ej. «ABRIL 2026»."
          error={errores['vigencia'] ?? null}
        />
        <div>
          <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
            Guardar datos
          </Boton>
        </div>
      </form>
    </Tarjeta>
  );
}

/** Precios de la lista con búsqueda y páginas en la dirección; cada precio se edita en su celda. */
function Precios({ lista, alCambiar }: { lista: Lista; alCambiar: (mensaje: string) => void }) {
  const router = useRouter();
  const parametros = useSearchParams();
  const filtros = leerFiltros(parametros, DEFINICION);
  const pagina = leerPagina(parametros);
  const base = `/listas/${lista.id}`;
  const precios = useConsulta<Pagina<PrecioFila>>(
    `listas/${segmento(lista.id)}/precios${consulta({ ...filtros, pagina, porPagina: POR_PAGINA })}`,
  );
  const datos = precios.datos;

  return (
    <Tarjeta>
      <h2 className="text-lg font-semibold text-neutral-900">Precios</h2>
      <p className="mt-1 text-sm text-neutral-700">
        En pesos, sin IVA. Para poner el precio de un producto que no aparece aquí, abra su ficha en
        Productos.
      </p>
      <div className="mt-4 flex flex-col gap-4">
        <BarraFiltros
          key={parametros.toString()}
          nombre="precios"
          hrefLimpiar={base}
          hayFiltros={hayFiltros(filtros)}
          alFiltrar={(valores) =>
            router.push(
              `${base}${consulta({ q: valorDe(valores, 'q'), de: valorDe(valores, 'de') })}`,
            )
          }
        >
          <Campo
            etiqueta="Buscar"
            name="q"
            type="search"
            maxLength={100}
            defaultValue={filtros.q}
            ayuda="Código, referencia o nombre."
          />
          <Selector
            etiqueta="Mostrar"
            name="de"
            vacia="Productos y paquetes"
            defaultValue={filtros.de}
            opciones={[
              ['producto', 'Solo productos'],
              ['paquete', 'Solo paquetes'],
            ]}
          />
        </BarraFiltros>
        {precios.error ? (
          <ErrorCarga mensaje={precios.error} alReintentar={precios.recargar} />
        ) : null}
        <p role="status" className="text-sm text-neutral-700">
          {precios.cargando
            ? 'Cargando precios…'
            : datos
              ? `${numero(datos.total)} ${datos.total === 1 ? 'precio' : 'precios'}.`
              : ''}
        </p>
        {datos ? (
          <>
            <Tabla titulo={`Precios de la lista ${lista.numero}`} ocupada={precios.cargando}>
              <Encabezado>
                <th scope="col" className={TH}>
                  Producto o paquete
                </th>
                <th scope="col" className={TH}>
                  Código
                </th>
                <th scope="col" className={`${TH} text-right`}>
                  Precio sin IVA
                </th>
              </Encabezado>
              <tbody>
                {datos.filas.length === 0 ? (
                  <tr>
                    <td colSpan={3} className={`${TD} py-6 text-center text-neutral-700`}>
                      No hay precios con estos filtros.
                    </td>
                  </tr>
                ) : null}
                {datos.filas.map((fila) => {
                  // Cada precio es de un producto o de un paquete (CHECK de la BD).
                  const articulo = fila.producto
                    ? {
                        nombre: fila.producto.referencia,
                        ruta: `productos/${segmento(fila.producto.id)}`,
                      }
                    : fila.paquete
                      ? {
                          nombre: fila.paquete.nombre,
                          ruta: `paquetes/${segmento(fila.paquete.id)}`,
                        }
                      : null;
                  if (!articulo) return null;
                  const { nombre } = articulo;
                  const ruta = `listas/${segmento(lista.id)}/${articulo.ruta}`;
                  return (
                    <tr key={fila.id} className={FILA}>
                      <th scope="row" className={`${TD} text-left font-normal`}>
                        {fila.producto ? (
                          <>
                            <Link
                              href={`/productos/${fila.producto.id}`}
                              className={`font-medium ${ENLACE}`}
                            >
                              {fila.producto.referencia}
                            </Link>
                            <span className="block text-neutral-700">
                              {fila.producto.nombre}
                              {fila.producto.activo ? '' : ' · oculto'}
                            </span>
                          </>
                        ) : (
                          <>
                            <span className="font-medium">{nombre}</span>
                            <span className="block text-neutral-700">Paquete</span>
                          </>
                        )}
                      </th>
                      <td className={TD}>
                        {fila.producto?.codigo ?? <SinDato texto="Sin código" />}
                      </td>
                      <td className={`${TD} text-right`}>
                        <EditorPrecio
                          descripcion={`${nombre} en la lista ${lista.numero}`}
                          precio={fila.precio}
                          ruta={ruta}
                          alCambiar={(_, mensaje) => {
                            alCambiar(mensaje);
                            precios.recargar();
                          }}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </Tabla>
            <Paginacion
              nombre="precios"
              pagina={pagina}
              porPagina={POR_PAGINA}
              total={datos.total}
              hrefDe={(otra) => `${base}${consulta({ ...filtros, pagina: otra })}`}
            />
          </>
        ) : null}
      </div>
    </Tarjeta>
  );
}
