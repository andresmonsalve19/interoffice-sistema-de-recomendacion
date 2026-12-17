'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { type ReactNode, Suspense, useEffect, useRef, useState } from 'react';
import { Dialogo } from '../../../../componentes/dialogo';
import {
  Cifra,
  Cifras,
  ENLACE_BOTON,
  EstadoImportacion,
  PasosImportacion,
} from '../../../../componentes/importacion';
import { EnlaceRegreso } from '../../../../componentes/regreso';
import {
  ENLACE_SUELTO,
  Encabezado,
  ErrorCarga,
  FILA,
  SinDato,
  TD,
  TH,
  TH_NUM,
  Tabla,
} from '../../../../componentes/tabla';
import {
  AYUDA,
  Aviso,
  Boton,
  ENLACE_SECUNDARIO,
  RegionMensaje,
  Selector,
} from '../../../../componentes/ui';
import { segmento } from '../../../../lib/api';
import { fechaHora, numero } from '../../../../lib/catalogo';
import { useConsulta, useEnvio } from '../../../../lib/datos';
import { resultadoDeError } from '../../../../lib/errores';
import { consulta, esUuid } from '../../../../lib/filtros';
import {
  type AccionCambio,
  type CambioImportacion,
  destinoResultado,
  ESTADOS_EN_CURSO,
  type EstadoImportacion as Estado,
  type ImportacionDetalle,
  MAX_ERRORES_GUARDADOS,
  MODOS_IMPORTACION,
  NOMBRES_CIFRAS,
  nombreCampo,
  pideReautenticacion,
  partirEtiqueta,
  plural,
  type ProblemaImportacion,
  type ResultadoImportacion,
  type ResumenImportacion,
  textoFila,
  textoResultado,
  textoValor,
  type TipoImportacion,
  TIPOS_IMPORTACION,
  venceEn,
} from '../../../../lib/importaciones';
import { useSesion } from '../../../../lib/sesion';
import { useTitulo } from '../../../../lib/titulo';

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };
type AlCambiar = (mensaje: Mensaje | null) => void;

/**
 * Sondeo: pregunta seguido al principio y más espaciado después (2 s, 5 s y 10 s), porque cada
 * respuesta trae el detalle completo (hasta miles de cambios).
 */
function esperaSondeo(transcurridoMs: number): number {
  if (transcurridoMs < 30_000) return 2_000;
  if (transcurridoMs < 120_000) return 5_000;
  return 10_000;
}
/**
 * Tras este tiempo deja de preguntar solo, hasta «Seguir revisando»: cada respuesta renueva la
 * inactividad de la sesión, y una pestaña olvidada no debe mantenerla abierta (docs/03 §2).
 */
const TOPE_SONDEO_MS = 10 * 60_000;
/** Cambios que se muestran de una vez; «Mostrar más» agrega otros tantos. */
const CAMBIOS_POR_TANDA = 200;
/** Estados del asistente (pasos 3 y 4); los demás se ven como una importación anterior. */
const EN_ASISTENTE: readonly Estado[] = ['PENDIENTE', 'VALIDANDO', 'VISTA_PREVIA', 'APLICANDO'];
/** Diseño `.sec-c`. */
const SECCION =
  'flex min-w-0 flex-col gap-3.5 rounded-tarjeta border border-filete bg-white p-4 sm:px-[22px] sm:py-5';
const TITULO = 'text-[19px] leading-snug font-bold text-tinta outline-none';

/** Lo que el texto de estado anuncia (es `role="status"`): dice qué pasó, no solo el estado. */
function textoEstado(datos: ImportacionDetalle): string {
  switch (datos.estado) {
    case 'PENDIENTE':
      return 'En cola: el archivo espera su turno para revisarse.';
    case 'VALIDANDO':
      return 'Revisando el archivo…';
    case 'VISTA_PREVIA': {
      const errores = datos.errores?.length ?? 0;
      if (errores === 0) return 'Revisión terminada: la vista previa está lista para revisar.';
      return errores > MAX_ERRORES_GUARDADOS
        ? `Revisión terminada: el archivo tiene más de ${numero(MAX_ERRORES_GUARDADOS)} errores y no se puede aplicar.`
        : `Revisión terminada: el archivo tiene ${numero(errores)} ${errores === 1 ? 'error' : 'errores'} y no se puede aplicar.`;
    }
    case 'APLICANDO':
      return 'Aplicando los cambios…';
    case 'COMPLETADA':
      return 'Se aplicó la importación.';
    case 'FALLIDA':
      return 'Falló: no se aplicó ningún cambio.';
    case 'CANCELADA':
      return 'Cancelada: no se aplicó ningún cambio.';
  }
}

/** «Lista 2 · CLIENTE FINAL REPETITIVO · Agregar y actualizar». */
function textoListaYModo(datos: ImportacionDetalle): string {
  const lista = datos.lista ? `Lista ${datos.lista.numero} · ${datos.lista.nombre} · ` : '';
  return `${lista}${MODOS_IMPORTACION[datos.modo]}`;
}

/** Vuelve al archivo con lo mismo elegido («Ya lo corregí: subir otra vez»). */
function hrefSubirOtraVez(datos: ImportacionDetalle): string {
  return `/importaciones${consulta({
    subir: datos.tipo,
    lista: datos.lista?.id ?? null,
    modo: datos.modo,
  })}`;
}

export default function PaginaImportacion() {
  return (
    <Suspense
      fallback={
        <p role="status" className="text-suave">
          Cargando importación…
        </p>
      }
    >
      <Importacion />
    </Suspense>
  );
}

function Importacion() {
  const { id } = useParams<{ id: string }>();
  const valido = esUuid(id);
  const importacion = useConsulta<ImportacionDetalle>(
    valido ? `importaciones/${segmento(id)}` : null,
  );
  const datos = importacion.datos;
  const { recargar, cargando, error } = importacion;
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const contenido = useRef<HTMLDivElement>(null);
  useTitulo(
    datos ? `${TIPOS_IMPORTACION[datos.tipo]} del ${fechaHora(datos.createdAt)}` : null,
    'Importaciones',
  );

  // Se ve como el asistente (pasos 3 y 4) si en esta visita pasó por la vista previa o el
  // trabajo del worker; si no, como una importación anterior (con «Volver a Importaciones»).
  const [enAsistente, setEnAsistente] = useState(false);
  if (!enAsistente && datos && EN_ASISTENTE.includes(datos.estado)) setEnAsistente(true);
  const asistente = enAsistente || (datos !== null && EN_ASISTENTE.includes(datos.estado));

  // Mientras el worker trabaja, pregunta otra vez cuando llega cada respuesta (no en intervalo
  // fijo: una respuesta lenta no se corta con la siguiente). Para si falla (hasta «Reintentar»),
  // si la pestaña está oculta y tras `TOPE_SONDEO_MS` (hasta «Seguir revisando»).
  const enCurso = datos !== null && ESTADOS_EN_CURSO.includes(datos.estado);
  const inicioSondeo = useRef<number | null>(null);
  const [pausado, setPausado] = useState(false);
  const [oculta, setOculta] = useState(false);
  useEffect(() => {
    const alCambiar = () => {
      // Volver a la pestaña es actividad: el tope cuenta de nuevo.
      if (!document.hidden) inicioSondeo.current = null;
      setOculta(document.hidden);
    };
    document.addEventListener('visibilitychange', alCambiar);
    return () => document.removeEventListener('visibilitychange', alCambiar);
  }, []);
  useEffect(() => {
    if (!enCurso) {
      inicioSondeo.current = null;
      return;
    }
    if (cargando || error || pausado || oculta) return;
    const inicio = (inicioSondeo.current ??= Date.now());
    const espera = setTimeout(
      () => {
        if (document.hidden) setOculta(true);
        else if (Date.now() - inicio >= TOPE_SONDEO_MS) setPausado(true);
        else recargar();
      },
      esperaSondeo(Date.now() - inicio),
    );
    return () => clearTimeout(espera);
  }, [enCurso, cargando, error, pausado, oculta, recargar]);

  /** El foco va al título de lo que se ve ahora (cada estado marca el suyo). */
  function enfocarTitulo() {
    contenido.current?.querySelector<HTMLElement>('[data-titulo-estado]')?.focus();
  }

  function seguirRevisando() {
    enfocarTitulo(); // el aviso con el botón se va: el foco no cae al <body>
    inicioSondeo.current = null;
    setPausado(false);
    recargar();
  }

  // Tras aplicar, el foco va al título cuando llega el estado nuevo (no antes: leería el
  // anterior). Si falló, el foco vuelve al botón (lo hace «Aplicar»).
  const enfocarAlLlegar = useRef(false);
  useEffect(() => {
    if (!enfocarAlLlegar.current || cargando || datos === null) return;
    enfocarAlLlegar.current = false;
    enfocarTitulo();
  }, [datos, cargando]);

  // Si el estado cambia por el sondeo y lo que tenía el foco desapareció (p. ej. «Descartar»
  // mientras se revisaba el archivo), el foco va al título y no se pierde en el <body>.
  const estado = datos?.estado ?? null;
  const estadoAnterior = useRef<Estado | null>(null);
  useEffect(() => {
    // También al llegar el primer estado: tras subir el archivo, el foco quedó en el <body>.
    const cambio = estado !== null && estado !== estadoAnterior.current;
    estadoAnterior.current = estado;
    if (!cambio) return;
    const activo = document.activeElement;
    if (activo === null || activo === document.body || !activo.isConnected) enfocarTitulo();
  }, [estado]);

  function trasCambio(texto: Mensaje | null) {
    setMensaje(texto);
    // Tras aplicar, el sondeo vuelve a empezar aunque se hubiera pausado antes.
    inicioSondeo.current = null;
    setPausado(false);
    if (texto?.tono !== 'error') enfocarAlLlegar.current = true;
    recargar();
  }

  if (!valido) {
    return (
      <div className="flex flex-col gap-[18px]">
        <EnlaceRegreso href="/importaciones" destino="Importaciones" />
        <h1 className="text-[28px] leading-tight font-bold text-indigo">
          Importación no encontrada
        </h1>
        <p className="text-suave">La dirección no corresponde a una importación.</p>
      </div>
    );
  }

  const paso = datos?.estado === 'COMPLETADA' ? 4 : 3;
  return (
    <div className="flex flex-col gap-[18px]">
      {datos && asistente ? (
        <>
          <div>
            <h1 className="text-[28px] leading-tight font-bold text-indigo">Nueva importación</h1>
            <p className="mt-1.5 text-suave">
              Clientes, stock o precios desde Excel. Nada cambia hasta que usted revise la vista
              previa y la aplique.
            </p>
          </div>
          <PasosImportacion actual={paso} />
        </>
      ) : (
        <>
          <EnlaceRegreso href="/importaciones" destino="Importaciones" />
          {datos ? (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-[28px] leading-tight font-bold text-indigo">
                  Importación de {TIPOS_IMPORTACION[datos.tipo].toLowerCase()}
                </h1>
                <EstadoImportacion estado={datos.estado} />
              </div>
              <p className="text-sm text-suave">
                <span className="break-all">{datos.nombreOriginal}</span>
                {` · ${textoListaYModo(datos)} · Subida el ${fechaHora(datos.createdAt)}${datos.actor ? ` por ${datos.actor.nombre}` : ''}`}
              </p>
            </div>
          ) : (
            <h1 className="text-[28px] leading-tight font-bold text-indigo">Importación</h1>
          )}
        </>
      )}

      {error && !datos ? <ErrorCarga mensaje={error} alReintentar={recargar} /> : null}
      {/* Siempre montado, para que el lector anuncie el estado nuevo (el error lo anuncia ErrorCarga). */}
      <p role="status" className="sr-only">
        {datos
          ? pausado && enCurso
            ? 'Se dejó de revisar el avance; pulse «Seguir revisando».'
            : textoEstado(datos)
          : ''}
      </p>
      {error && datos ? (
        <ErrorCarga mensaje={error} alReintentar={recargar} desactualizado />
      ) : null}
      {!datos && !error ? (
        <p role="status" className="text-suave">
          Cargando importación…
        </p>
      ) : null}

      {pausado && enCurso ? (
        <Aviso tono="info" titulo="Se dejó de revisar el avance">
          <p>
            Después de 10 minutos la página deja de preguntar sola, para que una pestaña olvidada no
            mantenga abierta la sesión.
          </p>
          <div className="mt-3">
            <Boton variante="secundario" onClick={seguirRevisando}>
              Seguir revisando
            </Boton>
          </div>
        </Aviso>
      ) : null}

      {datos ? (
        <div ref={contenido} className="flex flex-col gap-[18px]">
          <Contenido datos={datos} asistente={asistente} alCambiar={trasCambio} />
        </div>
      ) : null}
      {/* Abajo, junto a «Aplicar» y «Descartar»: un error al usarlos se ve donde se pulsó. */}
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
    </div>
  );
}

function Contenido({
  datos,
  asistente,
  alCambiar,
}: {
  datos: ImportacionDetalle;
  asistente: boolean;
  alCambiar: AlCambiar;
}) {
  const otra = asistente ? (
    <Link href={hrefSubirOtraVez(datos)} className={ENLACE_BOTON}>
      Subir otro archivo
    </Link>
  ) : (
    <Link href="/importaciones" className={ENLACE_BOTON}>
      Nueva importación
    </Link>
  );
  switch (datos.estado) {
    case 'PENDIENTE':
    case 'VALIDANDO':
    case 'APLICANDO':
      return (
        <section className={SECCION}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 data-titulo-estado tabIndex={-1} className={TITULO}>
              {datos.estado === 'APLICANDO'
                ? 'Aplicando los cambios…'
                : datos.estado === 'PENDIENTE'
                  ? 'El archivo espera su turno…'
                  : 'Revisando el archivo…'}
            </h2>
            <EstadoImportacion estado={datos.estado} />
          </div>
          <p className="text-sm text-suave">
            <span className="break-all">{datos.nombreOriginal}</span>
            {` · ${textoListaYModo(datos)}`}
          </p>
          <p className="text-tinta">
            {datos.estado === 'APLICANDO'
              ? 'Los cambios se aplican todos juntos: si algo falla, no queda ninguno a medias.'
              : 'La vista previa aparece aquí cuando termine la revisión; puede salir de la página y volver después.'}
          </p>
          {datos.estado === 'APLICANDO' ? null : (
            <div>
              <Descartar id={datos.id} alCambiar={alCambiar} />
            </div>
          )}
        </section>
      );
    case 'FALLIDA':
      return (
        <section className={SECCION}>
          <Aviso tono="error">
            <p data-titulo-estado tabIndex={-1} className="font-semibold outline-none">
              No se aplicó ningún cambio
            </p>
            {datos.errores && datos.errores.length > 0 ? (
              <ul className="mt-1 list-disc pl-5">
                {datos.errores.map((problema, indice) => (
                  <li key={indice}>{problema.mensaje}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-1">
                No se registró la causa. Suba el archivo otra vez; si vuelve a fallar, avise.
              </p>
            )}
          </Aviso>
          <div>{otra}</div>
        </section>
      );
    case 'CANCELADA':
      return (
        <section className={SECCION}>
          <Aviso tono="info">
            <p data-titulo-estado tabIndex={-1} className="outline-none">
              {datos.resultado?.vencida
                ? 'La vista previa venció sin aplicarse (dura 24 horas). No se aplicó ningún cambio.'
                : 'Se descartó sin aplicar ningún cambio.'}
            </p>
          </Aviso>
          <div>{otra}</div>
        </section>
      );
    case 'COMPLETADA':
      return (
        <>
          <Resultado datos={datos} />
          {!asistente && datos.preview ? (
            <TablaCambios
              vista={datos.preview}
              tipo={datos.tipo}
              titulo="Cambios aplicados"
              aplicada
            />
          ) : null}
        </>
      );
    case 'VISTA_PREVIA':
      return <VistaPrevia datos={datos} alCambiar={alCambiar} />;
  }
}

/** Paso 4 (diseño): el aviso verde, las cifras y adónde seguir. */
function Resultado({ datos }: { datos: ImportacionDetalle }) {
  const resultado: ResultadoImportacion = datos.resultado ?? datos.preview?.resumen ?? {};
  const nombres = NOMBRES_CIFRAS[datos.tipo];
  const destino = destinoResultado(datos.tipo, datos.lista);
  return (
    <section className={`${SECCION} items-start`}>
      <div className="self-stretch">
        <Aviso tono="exito">
          <p data-titulo-estado tabIndex={-1} className="outline-none">
            <b>Se aplicó la importación.</b>{' '}
            {textoResultado(datos.tipo, resultado, datos.lista?.numero ?? null)}
          </p>
        </Aviso>
      </div>
      <div className="self-stretch">
        <Cifras>
          {nombres.nuevos ? <Cifra valor={resultado.nuevos ?? 0} nombre="agregados" /> : null}
          <Cifra valor={resultado.modificados ?? 0} nombre="actualizados" />
          <Cifra valor={resultado.sinCambios ?? 0} nombre="sin cambios" />
          {nombres.quitados && (resultado.quitados ?? 0) > 0 ? (
            <Cifra
              valor={resultado.quitados ?? 0}
              nombre={datos.tipo === 'CLIENTES' ? 'desactivados' : 'quitados'}
            />
          ) : null}
        </Cifras>
      </div>
      {datos.tipo === 'STOCK' && resultado.movimientos !== undefined ? (
        <p className={AYUDA}>
          Movimientos de inventario registrados: {numero(resultado.movimientos)}.
        </p>
      ) : null}
      {datos.tipo === 'CLIENTES' && resultado.sesionesCerradas !== undefined ? (
        <p className={AYUDA}>
          Sesiones de clientes cerradas por cambio de lista o de correo, o por desactivación:{' '}
          {numero(resultado.sesionesCerradas)}.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Link href="/importaciones" className={ENLACE_BOTON}>
          Nueva importación
        </Link>
        <Link href={destino.href} className={ENLACE_SECUNDARIO}>
          {destino.texto}
        </Link>
      </div>
    </section>
  );
}

/** Paso 3 (diseño): resumen, errores por fila, avisos, lo que cambiaría, aplicar o descartar. */
function VistaPrevia({ datos, alCambiar }: { datos: ImportacionDetalle; alCambiar: AlCambiar }) {
  const vista = datos.preview;
  const errores = datos.errores ?? [];
  // La hora de abrir la página basta: la API revisa la vigencia al aplicar.
  const [ahora] = useState(() => Date.now());
  const vence = datos.venceAt ? new Date(datos.venceAt) : venceEn(datos.updatedAt);
  const vencida = vence.getTime() <= ahora;
  const nombres = NOMBRES_CIFRAS[datos.tipo];
  const resumen = vista?.resumen ?? null;

  return (
    <>
      <section className={SECCION}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 data-titulo-estado tabIndex={-1} className={`${TITULO} min-w-0`}>
            Resumen ·{' '}
            <span className="inline-block max-w-full [overflow-wrap:anywhere]">
              {datos.nombreOriginal}
            </span>
          </h2>
          <EstadoImportacion estado={datos.estado} />
        </div>
        <p className={AYUDA}>
          {[
            datos.lista ? `Lista ${datos.lista.numero}` : null,
            MODOS_IMPORTACION[datos.modo],
            vencida
              ? `Venció el ${fechaHora(vence.toISOString())}: suba el archivo otra vez`
              : `Se puede aplicar hasta el ${fechaHora(vence.toISOString())}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        <Cifras>
          {resumen ? <Cifra valor={resumen.filas} nombre="filas leídas" /> : null}
          {resumen && nombres.nuevos ? (
            <Cifra valor={resumen.nuevos} nombre={nombres.nuevos} />
          ) : null}
          {resumen ? <Cifra valor={resumen.modificados} nombre={nombres.modificados} /> : null}
          {resumen && nombres.quitados && (datos.modo === 'REEMPLAZO' || resumen.quitados > 0) ? (
            <Cifra valor={resumen.quitados} nombre={nombres.quitados} />
          ) : null}
          {resumen && (resumen.correosCambiados ?? 0) > 0 ? (
            <Cifra valor={resumen.correosCambiados ?? 0} nombre="correos que cambian" />
          ) : null}
          {vista ? <Cifra valor={vista.avisos.length} nombre="avisos" /> : null}
          {/* Con más de MAX, el worker guarda MAX y una línea «Y N más.». */}
          <Cifra
            valor={Math.min(errores.length, MAX_ERRORES_GUARDADOS)}
            nombre={
              errores.length > MAX_ERRORES_GUARDADOS
                ? 'errores o más'
                : errores.length === 1
                  ? 'error'
                  : 'errores'
            }
            rojo={errores.length > 0}
          />
        </Cifras>
      </section>

      {errores.length > 0 ? (
        <section className={`${SECCION} border-error-borde!`}>
          <h2 className={TITULO}>Errores por fila</h2>
          <Aviso tono="error">
            El archivo tiene errores: no se puede aplicar. Corríjalos en el Excel y súbalo otra vez.
          </Aviso>
          <TablaProblemas titulo="Errores por fila" problemas={errores} />
          <div>
            <Link href={hrefSubirOtraVez(datos)} className={ENLACE_SECUNDARIO}>
              Ya lo corregí: subir otra vez
            </Link>
          </div>
        </section>
      ) : null}

      {vista && vista.avisos.length > 0 ? (
        <section className={SECCION}>
          <h2 className={TITULO}>Avisos (no impiden aplicar)</h2>
          <ul className="m-0 flex list-disc flex-col gap-1.5 pl-5">
            {vista.avisos.map((aviso, indice) => (
              <li key={indice}>
                {aviso.fila === null
                  ? aviso.mensaje
                  : `Fila ${numero(aviso.fila)}: ${aviso.mensaje}`}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {vista ? (
        <TablaCambios
          vista={vista}
          tipo={datos.tipo}
          titulo={
            errores.length > 0 ? 'Lo que cambiaría con las filas sin errores' : 'Lo que cambiaría'
          }
        />
      ) : errores.length === 0 ? (
        <Aviso tono="error">No llegó la vista previa. Vuelva a cargar la página.</Aviso>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {resumen ? (
          <Aplicar
            datos={datos}
            resumen={resumen}
            bloqueada={errores.length > 0 || vencida}
            idMotivo={errores.length > 0 || vencida ? 'motivo-aplicar' : undefined}
            alCambiar={alCambiar}
          />
        ) : null}
        <Descartar id={datos.id} alCambiar={alCambiar} />
      </div>
      {errores.length > 0 || vencida ? (
        // El motivo junto al botón apagado, y cómo seguir (revisión de UI).
        <div className="-mt-2 flex flex-wrap items-center gap-3">
          <p id="motivo-aplicar" className={AYUDA}>
            {errores.length > 0
              ? 'No se puede aplicar: el archivo tiene errores. Corríjalos en el Excel y súbalo otra vez.'
              : `No se puede aplicar: la vista previa venció el ${fechaHora(vence.toISOString())}.`}
          </p>
          <Link href={hrefSubirOtraVez(datos)} className={ENLACE_SUELTO}>
            Subir el archivo otra vez
          </Link>
        </div>
      ) : null}
    </>
  );
}

function TablaProblemas({
  titulo,
  problemas,
}: {
  titulo: string;
  problemas: ProblemaImportacion[];
}) {
  // Sin la columna «Columna» del diseño: el sistema no la guarda y el mensaje la nombra
  // (context/12 B94 punto 13).
  return (
    <Tabla titulo={titulo}>
      <Encabezado>
        <th scope="col" className={`${TH} w-[12%]`}>
          Fila
        </th>
        <th scope="col" className={TH}>
          Qué pasa
        </th>
      </Encabezado>
      <tbody>
        {problemas.map((problema, indice) => (
          <tr key={indice} className={FILA}>
            <th
              scope="row"
              className={`${TD} text-left font-normal whitespace-nowrap tabular-nums`}
            >
              {problema.fila !== null
                ? numero(problema.fila)
                : // La línea final del worker («Y 12 más.») no es de todo el archivo.
                  /^Y \d/.test(problema.mensaje)
                  ? 'Otras filas'
                  : 'Todo el archivo'}
            </th>
            <td className={TD}>{problema.mensaje}</td>
          </tr>
        ))}
      </tbody>
    </Tabla>
  );
}

/** Qué identifica cada fila de cambios, según el tipo. */
const QUE_SE_CAMBIA: Record<TipoImportacion, string> = {
  CLIENTES: 'Cliente',
  STOCK: 'Producto',
  LISTA: 'Producto',
};

/** Diseño `.ant`: lo de antes, tachado. */
const ANTES = 'text-suave line-through';

function Valores({
  cambio,
  lado,
  tipo,
}: {
  cambio: CambioImportacion;
  lado: 'antes' | 'despues';
  tipo: TipoImportacion;
}) {
  if (lado === 'antes' && cambio.accion === 'nuevo') return <SinDato texto="Sin dato" />;
  if (lado === 'despues' && cambio.accion === 'quitado') {
    return <b>{tipo === 'CLIENTES' ? 'Se desactiva' : 'Se quita'}</b>;
  }
  const campos = Object.entries(cambio.campos);
  if (campos.length === 0) {
    return lado === 'antes' ? <SinDato texto="Sin dato" /> : <b>Se crea</b>;
  }
  // Un solo campo (el precio de una lista): solo el valor, como el diseño.
  const solo = campos.length === 1 && tipo === 'LISTA';
  const contenido: ReactNode[] = campos.map(([campo, valores]) => {
    const texto =
      valores === null
        ? lado === 'antes'
          ? 'dato personal'
          : 'cambia (dato personal: no se muestra)'
        : textoValor(campo, valores[lado]);
    return solo ? (
      texto
    ) : (
      <li key={campo}>
        <span className="font-medium">{nombreCampo(campo)}:</span> {texto}
      </li>
    );
  });
  const clase = lado === 'antes' && cambio.accion === 'modificado' ? ANTES : 'font-bold';
  return solo ? (
    <span className={clase}>{contenido}</span>
  ) : (
    <ul className={`flex flex-col gap-0.5 ${lado === 'antes' ? 'text-suave' : ''}`}>{contenido}</ul>
  );
}

function TablaCambios({
  vista,
  tipo,
  titulo,
  aplicada = false,
}: {
  vista: NonNullable<ImportacionDetalle['preview']>;
  tipo: TipoImportacion;
  titulo: string;
  aplicada?: boolean;
}) {
  const [accion, setAccion] = useState<AccionCambio | ''>('');
  const [visibles, setVisibles] = useState(CAMBIOS_POR_TANDA);
  const primeraNueva = useRef<HTMLTableCellElement>(null);
  /** Índice de la primera fila que agregó «Mostrar más», para llevarle el foco. */
  const [desde, setDesde] = useState<number | null>(null);
  const filtrados =
    accion === '' ? vista.cambios : vista.cambios.filter((cambio) => cambio.accion === accion);
  const mostrados = filtrados.slice(0, visibles);
  const conCodigo = tipo !== 'CLIENTES';
  const derecha = tipo === 'LISTA';
  const quitados = tipo === 'CLIENTES' ? 'desactivados' : 'quitados';

  // Tras «Mostrar más», el foco pasa a la primera fila agregada (si no, se queda en el botón,
  // que ya bajó, y el teclado tendría que recorrer lo anterior).
  useEffect(() => {
    if (desde !== null) primeraNueva.current?.focus();
  }, [desde]);

  if (vista.cambios.length === 0 && vista.cambiosOmitidos === 0) {
    return (
      <section className={SECCION}>
        <h2 className={TITULO}>{titulo}</h2>
        <p className="text-tinta">Nada cambia: el archivo coincide con lo que hay.</p>
      </section>
    );
  }

  const total = filtrados.length;
  return (
    <section className={SECCION}>
      <h2 className={TITULO}>{titulo}</h2>
      {/* El filtro y la fila se conservan (context/12 B94 punto 13). */}
      <div className="max-w-xs">
        <Selector
          etiqueta="Mostrar"
          value={accion}
          vacia="Todos los cambios"
          opciones={[
            ['nuevo', 'Solo nuevos'],
            ['modificado', 'Solo modificados'],
            ['quitado', `Solo ${quitados}`],
          ]}
          onChange={(evento) => {
            setAccion(evento.target.value as AccionCambio | '');
            setVisibles(CAMBIOS_POR_TANDA);
            setDesde(null);
          }}
        />
      </div>
      {/* Sin ancho mínimo: en el celular «Código» va bajo el producto y el antes y el después
          se ven sin deslizar (revisión de UI). */}
      <Tabla titulo={titulo}>
        <Encabezado>
          <th scope="col" className={`${TH} hidden w-[10%] sm:table-cell`}>
            Fila
          </th>
          <th scope="col" className={`${TH} w-[30%]`}>
            {QUE_SE_CAMBIA[tipo]}
          </th>
          {conCodigo ? (
            <th scope="col" className={`${TH} hidden w-[20%] sm:table-cell`}>
              Código
            </th>
          ) : null}
          <th scope="col" className={`${derecha ? TH_NUM : TH} hidden w-[20%] sm:table-cell`}>
            Antes
          </th>
          <th scope="col" className={`${derecha ? TH_NUM : TH} hidden w-[20%] sm:table-cell`}>
            Después
          </th>
        </Encabezado>
        <tbody>
          {mostrados.length === 0 ? (
            <tr>
              <td colSpan={conCodigo ? 5 : 4} className={`${TD} py-6! text-center text-suave!`}>
                No hay cambios de este tipo.
              </td>
            </tr>
          ) : null}
          {mostrados.map((cambio, indice) => {
            const { nombre, codigo } = conCodigo
              ? partirEtiqueta(cambio.etiqueta)
              : { nombre: cambio.etiqueta, codigo: null };
            return (
              <tr
                key={`${cambio.accion}-${cambio.fila ?? 'x'}-${cambio.id ?? ''}-${indice}`}
                className={FILA}
              >
                <td className={`${TD} hidden whitespace-nowrap tabular-nums sm:table-cell`}>
                  {cambio.fila === null ? textoFila(null) : numero(cambio.fila)}
                </td>
                {/* El foco tras «Mostrar más» va a esta celda, que se ve a todo ancho: los
                    lectores de pantalla la anuncian, y el contorno se ve. En el celular lleva
                    también la fila, el código y el antes y el después (revisión de UI). */}
                <th
                  scope="row"
                  ref={indice === desde ? primeraNueva : undefined}
                  tabIndex={indice === desde ? -1 : undefined}
                  className={`${TD} text-left font-semibold break-words focus:outline-2 focus:-outline-offset-2 focus:outline-accion-osc`}
                >
                  {nombre || 'Sin nombre'}
                  <span className="block font-normal text-suave tabular-nums sm:hidden">
                    {[
                      cambio.fila === null ? textoFila(null) : textoFila(cambio.fila),
                      conCodigo ? (codigo ?? 'Sin código') : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  <span className="mt-1 flex flex-wrap items-baseline gap-x-2 font-normal tabular-nums sm:hidden">
                    <span className="sr-only">Antes:</span>
                    <Valores cambio={cambio} lado="antes" tipo={tipo} />
                    <span aria-hidden="true">→</span>
                    <span className="sr-only">Después:</span>
                    <Valores cambio={cambio} lado="despues" tipo={tipo} />
                  </span>
                </th>
                {conCodigo ? (
                  <td className={`${TD} hidden whitespace-nowrap tabular-nums sm:table-cell`}>
                    {codigo ?? <SinDato texto="Sin código" />}
                  </td>
                ) : null}
                <td
                  className={`${TD} hidden tabular-nums sm:table-cell ${derecha ? 'text-right' : ''}`}
                >
                  <Valores cambio={cambio} lado="antes" tipo={tipo} />
                </td>
                <td
                  className={`${TD} hidden tabular-nums sm:table-cell ${derecha ? 'text-right' : ''}`}
                >
                  <Valores cambio={cambio} lado="despues" tipo={tipo} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </Tabla>
      <p role="status" className={AYUDA}>
        {`Mostrando ${numero(mostrados.length)} de ${numero(total)} ${total === 1 ? 'cambio' : 'cambios'}.`}
        {vista.cambiosOmitidos > 0
          ? ` Otros ${numero(vista.cambiosOmitidos)} cambios no se listan aquí, pero cuentan en el resumen y ${aplicada ? 'se aplicaron' : 'se aplican'}.`
          : ''}
      </p>
      {mostrados.length < filtrados.length ? (
        <div>
          <Boton
            variante="secundario"
            onClick={() => {
              setDesde(mostrados.length);
              setVisibles(mostrados.length + CAMBIOS_POR_TANDA);
            }}
          >
            {`Mostrar ${numero(Math.min(CAMBIOS_POR_TANDA, filtrados.length - mostrados.length))} cambios más`}
          </Boton>
        </div>
      ) : null}
    </section>
  );
}

/** «Se cambian 15 precios de la lista 2. Queda en la auditoría.» (diseño). */
function textoAplicar(datos: ImportacionDetalle, resumen: ResumenImportacion): string {
  const puestos = resumen.nuevos + resumen.modificados;
  let texto: string;
  if (datos.tipo === 'LISTA') {
    const lista = datos.lista ? ` de la lista ${datos.lista.numero}` : '';
    // Sin contar dos veces: los quitados van aparte (revisión de código).
    const partes: string[] = [];
    if (puestos > 0) {
      partes.push(
        `Se ${puestos === 1 ? 'cambia' : 'cambian'} ${plural(puestos, 'precio', 'precios')}${lista}`,
      );
    }
    if (resumen.quitados > 0) {
      partes.push(
        `se ${resumen.quitados === 1 ? 'quita' : 'quitan'} ${plural(resumen.quitados, 'precio', 'precios')}${puestos > 0 ? '' : lista}`,
      );
    }
    texto = partes.length > 0 ? `${partes.join(' y ')}.` : `No cambia ningún precio${lista}.`;
    texto = texto.charAt(0).toUpperCase() + texto.slice(1);
  } else if (datos.tipo === 'STOCK') {
    texto =
      puestos > 0
        ? `Se cambia el stock de ${plural(puestos, 'producto', 'productos')}.`
        : 'No cambia el stock de ningún producto.';
  } else {
    const partes = [
      resumen.nuevos > 0 ? plural(resumen.nuevos, 'cliente nuevo', 'clientes nuevos') : null,
      resumen.modificados > 0
        ? plural(resumen.modificados, 'cliente con cambios', 'clientes con cambios')
        : null,
      resumen.quitados > 0
        ? plural(resumen.quitados, 'cliente desactivado', 'clientes desactivados')
        : null,
    ].filter((parte): parte is string => parte !== null);
    texto =
      partes.length > 0
        ? `${partes.join(', ').replace(/, ([^,]*)$/, ' y $1')}.`
        : 'No cambia ningún cliente.';
  }
  return `${texto} Queda en la auditoría.`;
}

function Aplicar({
  datos,
  resumen,
  bloqueada,
  idMotivo,
  alCambiar,
}: {
  datos: ImportacionDetalle;
  resumen: ResumenImportacion;
  /** Con errores o vencida: el botón se ve pero no se usa (diseño). */
  bloqueada: boolean;
  /** Id del texto que dice por qué no se puede aplicar. */
  idMotivo?: string | undefined;
  alCambiar: AlCambiar;
}) {
  const { pedir } = useSesion();
  const envio = useEnvio();
  // Tras aplicar, el botón sigue ocupado hasta que llega el estado nuevo y lo quita.
  const [hecho, setHecho] = useState(false);
  const [abierto, setAbierto] = useState(false);
  const boton = useRef<HTMLButtonElement>(null);
  const reautenticar = pideReautenticacion(datos.tipo, datos.modo);
  const correos = resumen.correosCambiados ?? 0;

  async function aplicar() {
    await envio.ejecutar(async () => {
      try {
        await pedir(`importaciones/${segmento(datos.id)}/aplicar`, {
          metodo: 'POST',
          accion: 'aplicar la importación',
        });
        setHecho(true);
        setAbierto(false);
        alCambiar(null);
      } catch (error) {
        setAbierto(false);
        requestAnimationFrame(() => boton.current?.focus());
        alCambiar(resultadoDeError(error));
      }
    });
  }

  return (
    <>
      <Boton
        ref={boton}
        disabled={bloqueada}
        ocupado={hecho}
        textoOcupado="Aplicando…"
        aria-describedby={idMotivo}
        onClick={() => setAbierto(true)}
      >
        Aplicar
      </Boton>
      <Dialogo
        abierto={abierto}
        alCerrar={() => setAbierto(false)}
        titulo="¿Aplicar la importación?"
        descripcion={
          // Todo en la descripción: el lector la lee al abrir, con el foco en «Cancelar».
          <div className="flex flex-col gap-2">
            <p>{textoAplicar(datos, resumen)}</p>
            {correos > 0 ? (
              <p>
                {correos === 1
                  ? 'Cambia el correo de 1 cliente: sus cotizaciones y el aviso de contraseña irán al correo nuevo.'
                  : `Cambia el correo de ${numero(correos)} clientes: sus cotizaciones y el aviso de contraseña irán al correo nuevo.`}
              </p>
            ) : null}
            <p>
              Si los datos cambiaron desde la revisión, no se aplica nada y hay que subir el archivo
              otra vez.
            </p>
            {reautenticar ? (
              <p>Antes le pediremos su contraseña y un código de la app autenticadora.</p>
            ) : null}
          </div>
        }
        icono="escudo"
        peligro={resumen.quitados > 0}
        tamano="chico"
        ocupado={envio.ocupado}
        pie={
          <>
            <Boton
              variante="secundario"
              aria-disabled={envio.ocupado || undefined}
              onClick={() => {
                if (!envio.ocupado) setAbierto(false);
              }}
            >
              Cancelar
            </Boton>
            <Boton
              variante={resumen.quitados > 0 ? 'peligro' : 'principal'}
              ocupado={envio.ocupado}
              textoOcupado="Aplicando…"
              onClick={() => void aplicar()}
            >
              Aplicar
            </Boton>
          </>
        }
      />
    </>
  );
}

/** Diseño: «Descartar» vuelve al primer paso, sin preguntar (no se aplica nada). */
function Descartar({ id, alCambiar }: { id: string; alCambiar: AlCambiar }) {
  const router = useRouter();
  const { pedir } = useSesion();
  const envio = useEnvio();
  // Tras descartar, sigue ocupado hasta que cambie la página: un segundo clic no da un 409.
  const [hecho, setHecho] = useState(false);

  async function descartar() {
    await envio.ejecutar(async () => {
      try {
        await pedir(`importaciones/${segmento(id)}/cancelar`, { metodo: 'POST' });
        setHecho(true);
        router.push('/importaciones?descartada=1');
      } catch (error) {
        alCambiar(resultadoDeError(error));
      }
    });
  }

  return (
    <Boton
      variante="secundario"
      ocupado={envio.ocupado || hecho}
      textoOcupado="Descartando…"
      onClick={() => void descartar()}
    >
      Descartar
    </Boton>
  );
}
