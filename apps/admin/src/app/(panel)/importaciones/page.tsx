'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useEffect, useId, useRef, useState } from 'react';
import {
  EstadoImportacion,
  GuiaImportacion,
  PasosImportacion,
  ZonaArchivo,
} from '../../../componentes/importacion';
import { BotonRegreso } from '../../../componentes/regreso';
import {
  BarraFiltros,
  ENLACE_SUELTO,
  Encabezado,
  ErrorCarga,
  FILA,
  Paginacion,
  SinDato,
  TD,
  TH,
  Tabla,
  valorDe,
} from '../../../componentes/tabla';
import { AYUDA, Boton, RegionMensaje, Selector } from '../../../componentes/ui';
import { type ArchivoDescargado, esError, mensajeDe, segmento } from '../../../lib/api';
import { fechaHora, type Lista, numero, type Pagina } from '../../../lib/catalogo';
import { useConsulta, useEnvio } from '../../../lib/datos';
import { guardarArchivo } from '../../../lib/descarga';
import { erroresPorCampo, resultadoDeError } from '../../../lib/errores';
import { consulta, hayFiltros, leerFiltros, leerPagina } from '../../../lib/filtros';
import { GUIAS, nombreRecomendado } from '../../../lib/guia-importacion';
import {
  ESPERA_SUBIDA_MS,
  ESTADOS_IMPORTACION,
  explicacionModo,
  type ImportacionFila,
  type ModoImportacion,
  MODOS_IMPORTACION,
  nombreParaSubir,
  PLANTILLAS,
  problemaArchivo,
  resumenCorto,
  TIPO_XLSX,
  TIPOS_IMPORTACION,
  type TipoImportacion,
  type LimitesImportacion,
} from '../../../lib/importaciones';
import { useSesion } from '../../../lib/sesion';
import { useTitulo } from '../../../lib/titulo';

const POR_PAGINA = 50;
const DEFINICION = {
  tipo: Object.keys(TIPOS_IMPORTACION),
  estado: Object.keys(ESTADOS_IMPORTACION),
} as const;
/** Diseño: precios, stock y clientes, en ese orden, con su ayuda. */
const OPCIONES: readonly (readonly [TipoImportacion, string])[] = [
  ['LISTA', 'El Excel de listas, con celdas combinadas.'],
  ['STOCK', 'Unidades y estado por código.'],
  ['CLIENTES', 'Documento, correo y lista.'],
];
/** Errores de la API sobre el archivo mismo, sin `detalles`: van bajo el archivo. */
const ERRORES_DEL_ARCHIVO = [
  'archivo_invalido',
  'demasiado_grande',
  'tipo_no_admitido',
  'tiempo_agotado',
] as const;
/** Diseño `.sec-c`. */
const SECCION =
  'flex min-w-0 flex-col gap-3.5 rounded-tarjeta border border-filete bg-white p-4 sm:px-[22px] sm:py-5';

function tipoDe(valor: string | null): TipoImportacion | null {
  return valor !== null && Object.hasOwn(TIPOS_IMPORTACION, valor)
    ? (valor as TipoImportacion)
    : null;
}
function modoDe(valor: string | null): ModoImportacion | null {
  return valor !== null && Object.hasOwn(MODOS_IMPORTACION, valor)
    ? (valor as ModoImportacion)
    : null;
}

export default function PaginaImportaciones() {
  return (
    <Suspense
      fallback={
        <p role="status" className="text-suave">
          Cargando importaciones…
        </p>
      }
    >
      <Importaciones />
    </Suspense>
  );
}

/**
 * Asistente de importación (diseño `PanelImportacion`, docs/11 etapa 4): «Qué va a importar» y
 * «Archivo» aquí; la vista previa y el resultado, en la página de cada importación. Debajo, la
 * guía del archivo y las importaciones anteriores. «Ya lo corregí: subir otra vez» vuelve con
 * `?subir=<tipo>&lista=<id>&modo=<modo>`, directo al archivo.
 */
function Importaciones() {
  const router = useRouter();
  const parametros = useSearchParams();
  const { pedir } = useSesion();
  useTitulo('Nueva importación', 'Importaciones');

  const [paso, setPaso] = useState<1 | 2>(() => (tipoDe(parametros.get('subir')) ? 2 : 1));
  const [tipo, setTipo] = useState<TipoImportacion>(
    () => tipoDe(parametros.get('subir')) ?? 'LISTA',
  );
  const [listaId, setListaId] = useState(() => parametros.get('lista') ?? '');
  const [modo, setModo] = useState<ModoImportacion>(
    () => modoDe(parametros.get('modo')) ?? 'UPSERT',
  );
  const [archivo, setArchivo] = useState<File | null>(null);
  const [errorLista, setErrorLista] = useState<string | null>(null);
  const [errorArchivo, setErrorArchivo] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<{ texto: string; tono: 'error' | 'info' } | null>(() =>
    parametros.get('descartada') === '1'
      ? { texto: 'Se descartó la importación: no cambió nada.', tono: 'info' }
      : null,
  );
  const [descargada, setDescargada] = useState<string | null>(null);
  const [hoy] = useState(() => new Date());
  const subida = useEnvio();
  const descarga = useEnvio();
  const idTipo = useId();
  const tituloPaso = useRef<HTMLHeadingElement>(null);
  // Al llegar con «subir otra vez» o tras descartar, el foco va al título del paso.
  const moverFoco = useRef(
    tipoDe(parametros.get('subir')) !== null || parametros.get('descartada') === '1',
  );

  const listas = useConsulta<{ filas: Lista[] }>('listas');
  // Tamaño máximo de Configuración (ADR-042); mientras llega, el del sistema.
  const limites = useConsulta<LimitesImportacion>('importaciones/limites');
  const filasListas = listas.datos?.filas ?? [];
  // Diseño: la lista 1 viene elegida.
  // Una lista de la dirección que ya no existe no cuenta (enlace viejo o editado).
  const listaValida = filasListas.some((lista) => lista.id === listaId) ? listaId : '';
  const listaElegida =
    listaValida || (filasListas.find((lista) => lista.numero === 1) ?? filasListas[0])?.id || '';
  const numeroLista = filasListas.find((lista) => lista.id === listaElegida)?.numero ?? null;
  // El stock solo se importa en modo agregar (la API rechaza el reemplazo).
  const modoEfectivo: ModoImportacion = tipo === 'STOCK' ? 'UPSERT' : modo;
  const guia = GUIAS[tipo];

  // Al cambiar de paso, el foco va al título del paso nuevo (no se pierde en el <body>).
  // El aviso de descartada se muestra una vez: sale de la dirección.
  useEffect(() => {
    if (parametros.get('descartada') === '1') router.replace('/importaciones', { scroll: false });
  }, [parametros, router]);
  useEffect(() => {
    if (!moverFoco.current) return;
    moverFoco.current = false;
    tituloPaso.current?.focus();
  }, [paso]);
  function irAlPaso(nuevo: 1 | 2) {
    moverFoco.current = true;
    setMensaje(null);
    // El archivo se elige en el paso 2: al volver, no queda uno guardado sin verse.
    setArchivo(null);
    setErrorArchivo(null);
    setPaso(nuevo);
  }

  function alContinuar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (tipo === 'LISTA' && listaElegida === '') {
      setErrorLista(
        listas.error
          ? 'No se pudieron cargar las listas.'
          : listas.datos
            ? 'Elija la lista.'
            : 'Espere a que carguen las listas.',
      );
      evento.currentTarget.querySelector<HTMLSelectElement>('select[name="listaId"]')?.focus();
      return;
    }
    setErrorLista(null);
    irAlPaso(2);
  }

  async function alSubir(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const formulario = evento.currentTarget;
    const problema = problemaArchivo(archivo, limites.datos?.megasArchivo);
    setErrorArchivo(problema);
    if (problema || archivo === null) {
      formulario.querySelector<HTMLInputElement>('input[type="file"]')?.focus();
      return;
    }
    setMensaje(null);
    await subida.ejecutar(async () => {
      try {
        const creada = await pedir<{ id: string }>(
          `importaciones${consulta({
            tipo,
            modo: modoEfectivo,
            listaId: tipo === 'LISTA' ? listaElegida : null,
            nombre: nombreParaSubir(archivo.name),
          })}`,
          {
            metodo: 'POST',
            archivo: { datos: archivo, tipo: TIPO_XLSX },
            esperaMs: ESPERA_SUBIDA_MS,
          },
        );
        router.push(`/importaciones/${segmento(creada.id)}`);
      } catch (error) {
        const porCampo = erroresPorCampo(error);
        const delArchivo =
          porCampo.archivo ??
          porCampo.nombre ??
          (ERRORES_DEL_ARCHIVO.some((codigo) => esError(error, codigo)) ? mensajeDe(error) : null);
        if (delArchivo) {
          setErrorArchivo(delArchivo);
          formulario.querySelector<HTMLInputElement>('input[type="file"]')?.focus();
        } else {
          setMensaje(resultadoDeError(error));
        }
      }
    });
  }

  async function descargarPlantilla() {
    setMensaje(null);
    setDescargada(null);
    await descarga.ejecutar(async () => {
      try {
        const recibido = await pedir<ArchivoDescargado>(
          `importaciones/plantillas/${segmento(PLANTILLAS[tipo])}`,
          { formato: 'archivo' },
        );
        const nombre = recibido.nombre ?? guia.plantilla;
        guardarArchivo(recibido, nombre);
        setDescargada(`Se descargó ${nombre}.`);
      } catch (error) {
        setMensaje(resultadoDeError(error));
      }
    });
  }

  return (
    <div className="flex flex-col gap-[18px]">
      <div>
        <h1 className="text-[28px] leading-tight font-bold text-indigo">Nueva importación</h1>
        <p className="mt-1.5 text-suave">
          Clientes, stock o precios desde Excel. Nada cambia hasta que usted revise la vista previa
          y la aplique.
        </p>
      </div>

      <PasosImportacion actual={paso} />

      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />

      {paso === 1 ? (
        <form noValidate onSubmit={alContinuar} className={SECCION}>
          <h2
            ref={tituloPaso}
            id={`${idTipo}-titulo`}
            tabIndex={-1}
            className="text-[19px] leading-snug font-bold text-tinta outline-none"
          >
            Qué va a importar
          </h2>
          <div
            role="radiogroup"
            aria-labelledby={`${idTipo}-titulo`}
            className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3"
          >
            {OPCIONES.map(([valor, ayuda]) => (
              <label
                key={valor}
                className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border-2 border-filete bg-white px-4 py-3.5 has-checked:border-indigo has-checked:bg-lila has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-indigo"
              >
                <input
                  type="radio"
                  name="tipo"
                  value={valor}
                  checked={tipo === valor}
                  onChange={() => {
                    setTipo(valor);
                    setDescargada(null);
                    setErrorLista(null);
                  }}
                  className="mt-0.5 size-5 flex-none accent-indigo outline-none"
                />
                <span>
                  <b>{TIPOS_IMPORTACION[valor]}</b>
                  <br />
                  <span className={AYUDA}>{ayuda}</span>
                </span>
              </label>
            ))}
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            {tipo === 'LISTA' ? (
              <Selector
                etiqueta="Lista"
                name="listaId"
                value={listaElegida}
                error={errorLista}
                {...(listas.datos ? {} : { vacia: 'Cargando listas…' })}
                onChange={(evento) => {
                  setListaId(evento.target.value);
                  setErrorLista(null);
                }}
                opciones={filasListas.map(
                  (lista) => [lista.id, `Lista ${lista.numero} · ${lista.nombre}`] as const,
                )}
              />
            ) : null}
            {tipo === 'STOCK' ? (
              // El stock solo se importa en un modo: texto fijo, no un campo que no se abre.
              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-semibold text-tinta">Modo</p>
                <p className="flex min-h-12 items-center text-base text-tinta">
                  {MODOS_IMPORTACION.UPSERT}
                </p>
                <p className={AYUDA}>
                  El stock se importa siempre así. {explicacionModo('STOCK', 'UPSERT')}
                </p>
              </div>
            ) : (
              <Selector
                etiqueta="Modo"
                name="modo"
                value={modoEfectivo}
                // Solo «Reemplazar» lleva ayuda: es el que quita (auditoría de diseño).
                {...(modoEfectivo === 'REEMPLAZO'
                  ? {
                      ayuda: `${explicacionModo(tipo, modoEfectivo)} Lo que se quitaría aparece en la vista previa antes de aplicar.`,
                    }
                  : {})}
                onChange={(evento) => setModo(evento.target.value as ModoImportacion)}
                opciones={Object.entries(MODOS_IMPORTACION)}
              />
            )}
          </div>
          {tipo === 'LISTA' && listas.error ? (
            <ErrorCarga mensaje={listas.error} alReintentar={listas.recargar} />
          ) : null}

          <p className={AYUDA}>
            {`¿No tiene el formato? Descargue la plantilla de ${TIPOS_IMPORTACION[tipo].toLowerCase()}, llénela y súbala. Abajo está la guía.`}{' '}
            <span className="ml-1.5 inline-block">
              <Boton
                variante="suave"
                tamano="chico"
                ocupado={descarga.ocupado}
                textoOcupado="Descargando…"
                onClick={() => void descargarPlantilla()}
              >
                Descargar {guia.plantilla}
              </Boton>
            </span>
          </p>
          <p role="status" className={`${AYUDA} empty:sr-only`}>
            {descargada}
          </p>
          <div>
            <Boton type="submit">Continuar</Boton>
          </div>
        </form>
      ) : (
        <form noValidate onSubmit={(evento) => void alSubir(evento)} className={SECCION}>
          <h2
            ref={tituloPaso}
            tabIndex={-1}
            className="text-[19px] leading-snug font-bold text-tinta outline-none"
          >
            Archivo de Excel · {TIPOS_IMPORTACION[tipo]}
          </h2>
          {/* Lo elegido en el paso 1, a la vista (también al volver con «subir otra vez»). */}
          <p className={AYUDA}>
            {[
              tipo === 'LISTA' && numeroLista !== null ? `Lista ${numeroLista}` : null,
              MODOS_IMPORTACION[modoEfectivo],
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <ZonaArchivo
            tipo={tipo}
            megas={limites.datos?.megasArchivo}
            error={errorArchivo}
            alElegir={(elegido) => {
              setArchivo(elegido);
              setErrorArchivo(null);
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <BotonRegreso destino="qué va a importar" onClick={() => irAlPaso(1)} />
            <Boton type="submit" alto={52} ocupado={subida.ocupado} textoOcupado="Subiendo…">
              Subir y revisar
            </Boton>
          </div>
          <p role="status" className={`${AYUDA} empty:sr-only`}>
            {subida.ocupado ? 'Subiendo el archivo; puede tardar hasta un minuto.' : ''}
          </p>
        </form>
      )}

      <GuiaImportacion
        tipo={tipo}
        megas={limites.datos?.megasArchivo}
        nombreRecomendado={nombreRecomendado(tipo, hoy, tipo === 'LISTA' ? numeroLista : null)}
      />

      {paso === 1 ? <Anteriores /> : null}
    </div>
  );
}

/** «Importaciones anteriores», con los filtros y las páginas de antes (context/12 B94 punto 13). */
function Anteriores() {
  const router = useRouter();
  const parametros = useSearchParams();
  const filtros = leerFiltros(parametros, DEFINICION);
  const pagina = leerPagina(parametros);
  const importaciones = useConsulta<Pagina<ImportacionFila>>(
    `importaciones${consulta({ ...filtros, pagina, porPagina: POR_PAGINA })}`,
  );
  const datos = importaciones.datos;
  return (
    // Sin nombre de región: la tabla ya es la región «Importaciones anteriores».
    <section className={SECCION}>
      <h2 className="text-[19px] leading-snug font-bold text-tinta">Importaciones anteriores</h2>
      <BarraFiltros
        nombre="importaciones anteriores"
        valores={filtros}
        enVivo
        clase="max-w-2xl [&>*:first-child]:flex-[1_1_150px]"
        alFiltrar={(valores, { reemplazar }) => {
          const destino = `/importaciones${consulta(
            Object.fromEntries(
              Object.keys(DEFINICION).map((clave) => [clave, valorDe(valores, clave)]),
            ),
          )}`;
          // Los filtros están abajo: la página no sube al principio.
          if (reemplazar) router.replace(destino, { scroll: false });
          else router.push(destino, { scroll: false });
        }}
      >
        <Selector
          etiqueta="Qué se importa"
          name="tipo"
          vacia="Todo"
          defaultValue={filtros.tipo}
          opciones={Object.entries(TIPOS_IMPORTACION)}
        />
        <Selector
          etiqueta="Estado"
          name="estado"
          vacia="Todos"
          defaultValue={filtros.estado}
          opciones={Object.entries(ESTADOS_IMPORTACION)}
        />
      </BarraFiltros>

      {importaciones.error ? (
        <ErrorCarga
          mensaje={importaciones.error}
          alReintentar={importaciones.recargar}
          desactualizado={datos !== null}
        />
      ) : null}
      <p role="status" className="sr-only">
        {importaciones.cargando
          ? 'Cargando importaciones…'
          : datos
            ? `${numero(datos.total)} ${datos.total === 1 ? 'importación' : 'importaciones'}.`
            : ''}
      </p>

      {datos ? (
        <Tabla
          titulo="Importaciones anteriores"
          ocupada={importaciones.cargando}
          anchoMinimo={860}
          pie={
            <Paginacion
              nombre="importaciones"
              pagina={pagina}
              porPagina={POR_PAGINA}
              total={datos.total}
              enPagina={datos.filas.length}
              hrefDe={(otra) => `/importaciones${consulta({ ...filtros, pagina: otra })}`}
              sinSubir
            />
          }
        >
          <Encabezado>
            <th scope="col" className={`${TH} w-[15%]`}>
              Subida
            </th>
            <th scope="col" className={`${TH} w-[18%]`}>
              Qué se importa
            </th>
            <th scope="col" className={`${TH} w-[22%]`}>
              Archivo
            </th>
            <th scope="col" className={`${TH} w-[12%]`}>
              Estado
            </th>
            <th scope="col" className={`${TH} w-[17%]`}>
              Resultado
            </th>
            <th scope="col" className={`${TH} w-[16%]`}>
              Subida por
            </th>
          </Encabezado>
          <tbody>
            {datos.filas.length === 0 ? (
              <tr>
                <td colSpan={6} className={`${TD} py-6! text-center text-suave!`}>
                  {hayFiltros(filtros)
                    ? 'No hay importaciones con estos filtros.'
                    : 'Aún no hay importaciones.'}
                </td>
              </tr>
            ) : null}
            {datos.filas.map((fila) => {
              const resumen = resumenCorto(fila.estado, fila.resumen, fila.cantidadErrores);
              return (
                <tr key={fila.id} className={FILA}>
                  <th
                    scope="row"
                    className={`${TD} text-left font-normal whitespace-nowrap tabular-nums`}
                  >
                    {/* Abre la importación (context/12 B94 punto 13). */}
                    <Link href={`/importaciones/${segmento(fila.id)}`} className={ENLACE_SUELTO}>
                      {fechaHora(fila.createdAt)}
                      <span className="sr-only">
                        {`: ${TIPOS_IMPORTACION[fila.tipo].toLowerCase()}, ${fila.nombreOriginal}`}
                      </span>
                    </Link>
                  </th>
                  <td className={TD}>
                    {TIPOS_IMPORTACION[fila.tipo]}
                    {fila.lista ? ` · ${fila.lista.numero}` : ''}
                  </td>
                  <td className={`${TD} break-all`}>{fila.nombreOriginal}</td>
                  <td className={TD}>
                    <EstadoImportacion estado={fila.estado} />
                  </td>
                  <td className={`${TD} tabular-nums`}>
                    {resumen ?? <SinDato texto="Sin resultado aún" />}
                  </td>
                  <td className={TD}>{fila.actor?.nombre ?? <SinDato texto="Sin dato" />}</td>
                </tr>
              );
            })}
          </tbody>
        </Tabla>
      ) : null}
    </section>
  );
}
