'use client';

import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useEffect, useRef, useState } from 'react';
import { CeldaPrecio } from '../../../../componentes/celda-precio';
import { Dialogo } from '../../../../componentes/dialogo';
import { Seccion } from '../../../../componentes/pagina';
import { EnlaceRegreso } from '../../../../componentes/regreso';
import {
  BarraFiltros,
  Encabezado,
  ErrorCarga,
  FILA,
  Paginacion,
  SinDato,
  TD,
  TH,
  TH_NUM,
  Tabla,
  valorDe,
} from '../../../../componentes/tabla';
import {
  AreaTexto,
  AYUDA,
  Boton,
  Campo,
  RegionMensaje,
  Selector,
} from '../../../../componentes/ui';
import { segmento } from '../../../../lib/api';
import { type Lista, numero, type Pagina, type PrecioFila } from '../../../../lib/catalogo';
import { useConsulta, useEnvio } from '../../../../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../../../../lib/errores';
import { consulta, esUuid, leerFiltros, leerPagina } from '../../../../lib/filtros';
import { useValores } from '../../../../lib/formulario';
import { useSesion } from '../../../../lib/sesion';
import { useTitulo } from '../../../../lib/titulo';

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };

const POR_PAGINA = 50;
const DEFINICION = { q: 'texto', de: ['producto', 'paquete'] } as const;

export default function PaginaLista() {
  return (
    <Suspense fallback={<p className="text-suave">Cargando lista…</p>}>
      <ListaDePrecios />
    </Suspense>
  );
}

function ListaDePrecios() {
  const { id } = useParams<{ id: string }>();
  const valido = esUuid(id);
  const lista = useConsulta<Lista>(valido ? `listas/${segmento(id)}` : null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  useTitulo(lista.datos ? `Lista ${lista.datos.numero}` : null, 'Listas de precios');

  const volver = <EnlaceRegreso href="/listas" destino="Listas de precios" />;
  if (!valido) {
    return (
      <div className="flex flex-col gap-[18px]">
        {volver}
        <h1 className="text-[28px] leading-tight font-bold text-indigo">Lista no encontrada</h1>
        <p className="text-suave">La dirección no corresponde a una lista de precios.</p>
      </div>
    );
  }
  const datos = lista.datos;
  return (
    <div className="flex flex-col gap-[18px]">
      {volver}
      {lista.error && !datos ? (
        <>
          <h1 className="text-[28px] leading-tight font-bold text-indigo">Lista de precios</h1>
          <ErrorCarga mensaje={lista.error} alReintentar={lista.recargar} />
        </>
      ) : null}
      {lista.error && datos ? (
        <ErrorCarga mensaje={lista.error} alReintentar={lista.recargar} desactualizado />
      ) : null}
      {!datos ? (
        lista.error ? null : (
          <p role="status" className="text-suave">
            Cargando lista…
          </p>
        )
      ) : (
        <>
          <div>
            <h1 className="text-[28px] leading-tight font-bold text-indigo">
              Lista {datos.numero} · {datos.nombre}
            </h1>
            <p className="mt-1.5 text-suave">
              {datos.esDefault
                ? 'Lista por defecto: la ven los clientes que se registran solos y los asignados a ella.'
                : 'La ven solo los clientes asignados a ella.'}{' '}
              {numero(datos.precios)} precios · {numero(datos.clientes)} clientes.
            </p>
          </div>
          <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />
          <div className="flex flex-wrap items-start gap-[18px]">
            <DatosLista
              lista={datos}
              alGuardar={() => {
                setMensaje({
                  texto: 'Datos de la lista guardados. Quedan en la auditoría.',
                  tono: 'exito',
                });
                lista.recargar();
              }}
            />
            <Precios
              lista={datos}
              alCambiar={(texto) => {
                setMensaje({ texto, tono: 'exito' });
                lista.recargar();
              }}
              alFallar={(texto) => setMensaje({ texto, tono: 'error' })}
            />
          </div>
          {datos.numero > 2 && !datos.esDefault ? <BorrarLista lista={datos} /> : null}
        </>
      )}
    </div>
  );
}

/**
 * Borrar una lista que creó el usuario (`DELETE listas/:id`, con confirmación de identidad). La API
 * no borra una con clientes o con importaciones en el historial.
 */
function BorrarLista({ lista }: { lista: Lista }) {
  const { pedir } = useSesion();
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { ocupado, ejecutar } = useEnvio();
  const conClientes = lista.clientes > 0;

  function borrar() {
    void ejecutar(async () => {
      setError(null);
      try {
        await pedir(`listas/${segmento(lista.id)}`, {
          metodo: 'DELETE',
          accion: `borrar la lista ${lista.numero}`,
        });
        router.replace('/listas');
      } catch (falla) {
        setError(resultadoDeError(falla).texto);
      }
    });
  }

  return (
    <Seccion titulo="Borrar la lista">
      <p className={AYUDA}>
        {conClientes
          ? 'Tiene clientes: asígneles otra lista en su ficha antes de borrarla.'
          : 'Se borra con sus precios y no se puede deshacer. Si tiene importaciones en el historial, se conserva.'}
      </p>
      <div>
        <Boton
          variante="peligro"
          aria-disabled={conClientes || undefined}
          onClick={() => {
            if (conClientes) return;
            setError(null);
            setAbierto(true);
          }}
        >
          Borrar la lista
        </Boton>
      </div>
      <Dialogo
        abierto={abierto}
        alCerrar={() => setAbierto(false)}
        tamano="chico"
        peligro
        icono="alerta"
        titulo={`¿Borrar la lista ${lista.numero} · ${lista.nombre}?`}
        descripcion={`Se borra con sus ${numero(lista.precios)} precios. No se puede deshacer; queda en la auditoría.`}
        ocupado={ocupado}
        pie={
          <>
            <Boton
              variante="secundario"
              onClick={() => {
                if (!ocupado) setAbierto(false);
              }}
              aria-disabled={ocupado || undefined}
            >
              Cancelar
            </Boton>
            <Boton variante="peligro" ocupado={ocupado} textoOcupado="Borrando…" onClick={borrar}>
              Borrar
            </Boton>
          </>
        }
      >
        <RegionMensaje mensaje={error} />
      </Dialogo>
    </Seccion>
  );
}

/** Nombre, descripción y vigencia (`PATCH listas/:id`). El número y el acceso no cambian aquí. */
function DatosLista({ lista, alGuardar }: { lista: Lista; alGuardar: () => void }) {
  const { pedir } = useSesion();
  // La versión son los datos mismos: los precios no cambian estos campos.
  const { valores, cambiar, marcarGuardado } = useValores(
    {
      nombre: lista.nombre,
      descripcion: lista.descripcion ?? '',
      vigencia: lista.vigencia ?? '',
    },
    JSON.stringify([lista.nombre, lista.descripcion, lista.vigencia]),
  );
  const { nombre, descripcion, vigencia } = valores;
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
        setMensaje({ texto: 'Revise los campos marcados.', tono: 'error' });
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
        const primero = Object.keys(porCampo)[0];
        if (primero) formulario.querySelector<HTMLElement>(`[name="${primero}"]`)?.focus();
      }
    });
  }

  return (
    <form
      onSubmit={enviar}
      noValidate
      aria-labelledby="titulo-datos-lista"
      className="flex min-w-0 flex-[1_1_300px]"
    >
      <Seccion className="w-full">
        <h2 id="titulo-datos-lista" className="text-[19px] leading-snug font-bold text-tinta">
          Datos de la lista
        </h2>
        <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
        <Campo
          etiqueta="Nombre"
          name="nombre"
          maxLength={100}
          value={nombre}
          onChange={(e) => cambiar('nombre', e.target.value)}
          error={errores['nombre'] ?? null}
        />
        <AreaTexto
          etiqueta="Descripción (opcional)"
          name="descripcion"
          rows={2}
          maxLength={300}
          value={descripcion}
          onChange={(e) => cambiar('descripcion', e.target.value)}
          error={errores['descripcion'] ?? null}
        />
        <Campo
          etiqueta="Vigencia (opcional)"
          name="vigencia"
          maxLength={50}
          value={vigencia}
          onChange={(e) => cambiar('vigencia', e.target.value)}
          ayuda="Como viene en el Excel, p. ej. «ABRIL 2026»."
          error={errores['vigencia'] ?? null}
        />
        <p className={AYUDA}>El número y el acceso no cambian aquí.</p>
        <div>
          <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
            Guardar
          </Boton>
        </div>
      </Seccion>
    </form>
  );
}

interface Quitando {
  nombre: string;
  ruta: string;
}

/**
 * Productos y paquetes con precio en la lista (diseño de PanelListas): búsqueda en vivo, «Mostrar»
 * (context/12 B94) y el precio editable en su celda. Mientras se edita, «Quitar» deja el artículo
 * sin precio en esta lista, con confirmación.
 */
function Precios({
  lista,
  alCambiar,
  alFallar,
}: {
  lista: Lista;
  alCambiar: (mensaje: string) => void;
  alFallar: (mensaje: string) => void;
}) {
  const { pedir } = useSesion();
  const router = useRouter();
  const parametros = useSearchParams();
  const filtros = leerFiltros(parametros, DEFINICION);
  const pagina = leerPagina(parametros);
  const base = `/listas/${lista.id}`;
  const precios = useConsulta<Pagina<PrecioFila>>(
    `listas/${segmento(lista.id)}/precios${consulta({ ...filtros, pagina, porPagina: POR_PAGINA })}`,
  );
  const datos = precios.datos;
  const [editando, setEditando] = useState<string | null>(null);
  const [quitando, setQuitando] = useState<Quitando | null>(null);
  const [errorQuitar, setErrorQuitar] = useState<string | null>(null);
  const { ocupado, ejecutar } = useEnvio();
  const total = useRef<HTMLParagraphElement>(null);
  // Se marca al quitar un precio; el foco pasa al total cuando llega la lista sin esa fila.
  const enfocarTotal = useRef(false);
  useEffect(() => {
    if (enfocarTotal.current && !precios.cargando) {
      enfocarTotal.current = false;
      // A un lugar que se ve: el buscador de la sección (el total es solo para el lector).
      const buscar = document.querySelector<HTMLElement>(
        'form[aria-label="Filtrar precios"] input[name="q"]',
      );
      (buscar ?? total.current)?.focus();
    }
  }, [precios.cargando, datos]);

  function quitar({ nombre, ruta }: Quitando) {
    void ejecutar(async () => {
      setErrorQuitar(null);
      try {
        await pedir(ruta, { metodo: 'DELETE' });
        setQuitando(null);
        setEditando(null);
        enfocarTotal.current = true;
        alCambiar(
          `Precio de ${nombre} quitado de la lista ${lista.numero}. Queda en la auditoría.`,
        );
        precios.recargar();
      } catch (error) {
        setErrorQuitar(resultadoDeError(error).texto);
      }
    });
  }

  return (
    <Seccion titulo="Productos y paquetes" className="flex-[2_1_460px]">
      <BarraFiltros
        nombre="precios"
        valores={filtros}
        enVivo
        alFiltrar={(valores, { reemplazar }) => {
          const destino = `${base}${consulta({ q: valorDe(valores, 'q'), de: valorDe(valores, 'de') })}`;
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
          placeholder="Código, referencia o nombre."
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
        <ErrorCarga
          mensaje={precios.error}
          alReintentar={precios.recargar}
          desactualizado={datos !== null}
        />
      ) : null}
      {/* Cuántos hay con la búsqueda; recibe el foco cuando se quita un precio y su fila sale. */}
      <p ref={total} tabIndex={-1} role="status" className="sr-only">
        {precios.cargando
          ? 'Cargando precios…'
          : datos
            ? `${numero(datos.total)} ${datos.total === 1 ? 'precio' : 'precios'}.`
            : ''}
      </p>
      {datos ? (
        <>
          <Tabla
            titulo={`Precios de la lista ${lista.numero}`}
            leyenda="Toque un precio para cambiarlo. Enter guarda; Esc cancela. En pesos, sin IVA."
            ocupada={precios.cargando}
            anchoMinimo={520}
          >
            <Encabezado>
              <th scope="col" className={`${TH} w-[46%]`}>
                Producto
              </th>
              <th scope="col" className={`${TH} w-[30%]`}>
                Código
              </th>
              <th scope="col" className={`${TH_NUM} w-[24%]`}>
                Precio sin IVA
              </th>
            </Encabezado>
            <tbody>
              {datos.filas.length === 0 ? (
                <tr>
                  <td colSpan={3} className={`${TD} py-6! text-center text-suave!`}>
                    No hay precios con esta búsqueda.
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
                    ? { nombre: fila.paquete.nombre, ruta: `paquetes/${segmento(fila.paquete.id)}` }
                    : null;
                if (!articulo) return null;
                const { nombre } = articulo;
                const ruta = `listas/${segmento(lista.id)}/${articulo.ruta}`;
                return (
                  <tr key={fila.id} className={FILA}>
                    <th scope="row" className={`${TD} text-left font-semibold`}>
                      {nombre}
                      {fila.paquete ? (
                        <span className="block text-[13px] font-normal text-suave">Paquete</span>
                      ) : fila.producto && !fila.producto.activo ? (
                        <span className="block text-[13px] font-normal text-suave">Oculto</span>
                      ) : null}
                    </th>
                    <td className={`${TD} cifra`}>
                      {fila.producto?.codigo ?? <SinDato texto="Sin código" />}
                    </td>
                    <td className={`${TD} cifra text-right`}>
                      <CeldaPrecio
                        precio={fila.precio}
                        ruta={ruta}
                        nombreCampo={`Precio de ${nombre} en la lista ${lista.numero}, sin IVA`}
                        nombreBoton={`Cambiar el precio de ${nombre} en la lista ${lista.numero}`}
                        editando={editando === fila.id}
                        alEditar={() => setEditando(fila.id)}
                        alTerminar={() =>
                          setEditando((abierta) => (abierta === fila.id ? null : abierta))
                        }
                        alFallar={alFallar}
                        alto={44}
                        alGuardar={(valor) => {
                          precios.actualizar((anteriores) => ({
                            ...anteriores,
                            filas: anteriores.filas.map((otra) =>
                              otra.id === fila.id ? { ...otra, precio: valor } : otra,
                            ),
                          }));
                          alCambiar(`Precio de ${nombre} guardado. Queda en la auditoría.`);
                        }}
                        extra={
                          <Boton
                            variante="suave"
                            tamano="chico"
                            aria-label={`Quitar el precio de ${nombre}`}
                            onClick={() => {
                              setErrorQuitar(null);
                              setQuitando({ nombre, ruta });
                            }}
                          >
                            Quitar
                          </Boton>
                        }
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
            enPagina={datos.filas.length}
            hrefDe={(otra) => `${base}${consulta({ ...filtros, pagina: otra })}`}
          />
        </>
      ) : null}
      <Dialogo
        abierto={quitando !== null}
        alCerrar={() => {
          if (!ocupado) setQuitando(null);
        }}
        tamano="chico"
        peligro
        icono="alerta"
        titulo={`¿Quitar el precio de ${quitando?.nombre ?? ''}?`}
        descripcion={`Deja de venderse con la lista ${lista.numero}. Queda en la auditoría.`}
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
      >
        <RegionMensaje mensaje={errorQuitar} />
      </Dialogo>
    </Seccion>
  );
}
