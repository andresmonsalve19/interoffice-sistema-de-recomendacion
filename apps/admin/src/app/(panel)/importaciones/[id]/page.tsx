'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { ENLACE_BOTON, EstadoImportacion } from '../../../../componentes/importacion';
import { ENLACE, Encabezado, ErrorCarga, FILA, TD, TH, Tabla } from '../../../../componentes/tabla';
import {
  Aviso,
  Boton,
  Confirmacion,
  RegionMensaje,
  Selector,
  Tarjeta,
} from '../../../../componentes/ui';
import { segmento } from '../../../../lib/api';
import { fechaHora, numero } from '../../../../lib/catalogo';
import { useConsulta, useEnvio } from '../../../../lib/datos';
import { resultadoDeError } from '../../../../lib/errores';
import { esUuid } from '../../../../lib/filtros';
import {
  type AccionCambio,
  type CambioImportacion,
  ESTADOS_EN_CURSO,
  type EstadoImportacion as Estado,
  type ImportacionDetalle,
  MAX_ERRORES_GUARDADOS,
  MODOS_IMPORTACION,
  nombreCampo,
  pideReautenticacion,
  type ProblemaImportacion,
  type ResultadoImportacion,
  type ResumenImportacion,
  textoFila,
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
      return 'Aplicada.';
    case 'FALLIDA':
      return 'Falló: no se aplicó ningún cambio.';
    case 'CANCELADA':
      return 'Cancelada: no se aplicó ningún cambio.';
  }
}

/** Cómo se llama cada acción en la tabla; un cliente «quitado» en realidad se desactiva. */
function nombreAccion(accion: AccionCambio, tipo: TipoImportacion): string {
  if (accion === 'nuevo') return 'Nuevo';
  if (accion === 'modificado') return 'Modificado';
  return tipo === 'CLIENTES' ? 'Se desactiva' : 'Se quita';
}

function nombreQuitados(tipo: TipoImportacion): string {
  return tipo === 'CLIENTES' ? 'desactivados' : 'quitados';
}

/** Qué identifica cada fila de cambios, según el tipo. */
const QUE_SE_CAMBIA: Record<TipoImportacion, string> = {
  CLIENTES: 'Cliente',
  STOCK: 'Producto',
  LISTA: 'Producto o paquete',
};

export default function PaginaImportacion() {
  return (
    <Suspense
      fallback={
        <p role="status" className="text-neutral-700">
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
  const estadoRef = useRef<HTMLParagraphElement>(null);
  useTitulo(
    datos ? `${TIPOS_IMPORTACION[datos.tipo]} del ${fechaHora(datos.createdAt)}` : null,
    'Importaciones',
  );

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

  function seguirRevisando() {
    estadoRef.current?.focus(); // el aviso con el botón se va: el foco no cae al <body>
    inicioSondeo.current = null;
    setPausado(false);
    recargar();
  }

  // Tras aplicar o descartar, el foco va al texto de estado cuando llega el estado nuevo (no
  // antes: leería el anterior). Si falló, el foco vuelve al botón (lo hacen Aplicar y Descartar).
  const enfocarEstado = useRef(false);
  useEffect(() => {
    if (!enfocarEstado.current || cargando || datos === null) return;
    enfocarEstado.current = false;
    estadoRef.current?.focus();
  }, [datos, cargando]);

  // Si el estado cambia por el sondeo y lo que tenía el foco desapareció (p. ej. «Descartar»
  // mientras se revisaba el archivo), el foco va al texto de estado y no se pierde en el <body>.
  const estado = datos?.estado ?? null;
  const estadoAnterior = useRef<Estado | null>(null);
  useEffect(() => {
    const cambio = estadoAnterior.current !== null && estado !== estadoAnterior.current;
    estadoAnterior.current = estado;
    if (!cambio) return;
    const activo = document.activeElement;
    if (activo === null || activo === document.body || !activo.isConnected) {
      estadoRef.current?.focus();
    }
  }, [estado]);

  function trasCambio(texto: Mensaje | null) {
    setMensaje(texto);
    if (texto?.tono !== 'error') enfocarEstado.current = true;
    recargar();
  }

  const volver = (
    <Link href="/importaciones" className={`text-sm ${ENLACE}`}>
      Volver a importaciones
    </Link>
  );
  if (!valido) {
    return (
      <div className="flex flex-col gap-4">
        {volver}
        <h1 className="text-2xl font-semibold text-neutral-900">Importación no encontrada</h1>
        <p className="text-neutral-700">La dirección no corresponde a una importación.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {volver}
      {error && !datos ? (
        <>
          <h1 className="text-2xl font-semibold text-neutral-900">Importación</h1>
          <ErrorCarga mensaje={error} alReintentar={recargar} />
        </>
      ) : null}
      {/* Siempre montado, para que el lector anuncie cuando el sondeo falla. */}
      <p role="alert" className="sr-only">
        {error && datos ? 'No se pudo actualizar el estado de la importación.' : ''}
      </p>
      {error && datos ? (
        <ErrorCarga mensaje={error} alReintentar={recargar} desactualizado />
      ) : null}
      {!datos && !error ? (
        <p role="status" className="text-neutral-700">
          Cargando importación…
        </p>
      ) : null}

      {datos ? (
        <>
          <div>
            <h1 className="text-2xl font-semibold text-neutral-900">
              Importación de {TIPOS_IMPORTACION[datos.tipo].toLowerCase()}
            </h1>
            <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
              <dt className="font-medium text-neutral-900">Archivo</dt>
              <dd className="break-all text-neutral-800">{datos.nombreOriginal}</dd>
              {datos.lista ? (
                <>
                  <dt className="font-medium text-neutral-900">Lista</dt>
                  <dd className="text-neutral-800">
                    Lista {datos.lista.numero}: {datos.lista.nombre}
                  </dd>
                </>
              ) : null}
              <dt className="font-medium text-neutral-900">Modo</dt>
              <dd className="text-neutral-800">{MODOS_IMPORTACION[datos.modo]}</dd>
              <dt className="font-medium text-neutral-900">Subida</dt>
              <dd className="text-neutral-800">
                {fechaHora(datos.createdAt)}
                {datos.actor ? `, por ${datos.actor.nombre}` : ''}
              </dd>
            </dl>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* El párrafo de al lado dice lo mismo, con más detalle: no se lee dos veces. */}
            <span aria-hidden="true">
              <EstadoImportacion estado={datos.estado} />
            </span>
            <p
              ref={estadoRef}
              role="status"
              tabIndex={-1}
              className="text-sm text-neutral-800 outline-none"
            >
              {textoEstado(datos)}
            </p>
          </div>

          {pausado && enCurso ? (
            <Aviso tono="info" titulo="Se dejó de revisar el avance">
              <p>
                Después de 10 minutos la página deja de preguntar sola, para que una pestaña
                olvidada no mantenga abierta la sesión.
              </p>
              <div className="mt-3">
                <Boton variante="secundario" onClick={seguirRevisando}>
                  Seguir revisando
                </Boton>
              </div>
            </Aviso>
          ) : null}

          <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />

          <Contenido datos={datos} alCambiar={trasCambio} />
        </>
      ) : null}
    </div>
  );
}

function Contenido({ datos, alCambiar }: { datos: ImportacionDetalle; alCambiar: AlCambiar }) {
  switch (datos.estado) {
    case 'PENDIENTE':
    case 'VALIDANDO':
      return (
        <Tarjeta>
          <p className="text-neutral-800">
            La vista previa aparece aquí cuando termine la revisión; puede salir de la página y
            volver después.
          </p>
          <div className="mt-4">
            <Descartar id={datos.id} alCambiar={alCambiar} />
          </div>
        </Tarjeta>
      );
    case 'APLICANDO':
      return (
        <Tarjeta>
          <p className="text-neutral-800">
            Los cambios se aplican todos juntos: si algo falla, no queda ninguno a medias.
          </p>
        </Tarjeta>
      );
    case 'FALLIDA':
      return (
        <>
          <Aviso tono="error" titulo="No se aplicó ningún cambio">
            {datos.errores && datos.errores.length > 0 ? (
              <ul className="list-disc pl-5">
                {datos.errores.map((problema, indice) => (
                  <li key={indice}>{problema.mensaje}</li>
                ))}
              </ul>
            ) : (
              <p>No se registró la causa. Suba el archivo otra vez; si vuelve a fallar, avise.</p>
            )}
          </Aviso>
          <SubirOtra />
        </>
      );
    case 'CANCELADA':
      return (
        <>
          <Aviso tono="info">
            {datos.resultado?.vencida
              ? 'La vista previa venció sin aplicarse (dura 24 horas). No se aplicó ningún cambio.'
              : 'Se descartó sin aplicar ningún cambio.'}
          </Aviso>
          <SubirOtra />
        </>
      );
    case 'COMPLETADA':
      return (
        <>
          <Aviso tono="exito" titulo="Se aplicó la importación">
            <ResumenResultado resultado={datos.resultado} tipo={datos.tipo} />
          </Aviso>
          {datos.preview ? (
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

function SubirOtra() {
  return (
    <div>
      <Link href="/importaciones/nueva" className={ENLACE_BOTON}>
        Subir otro archivo
      </Link>
    </div>
  );
}

function VistaPrevia({ datos, alCambiar }: { datos: ImportacionDetalle; alCambiar: AlCambiar }) {
  const vista = datos.preview;
  const errores = datos.errores ?? [];
  // La hora de abrir la página basta: la API revisa la vigencia al aplicar.
  const [ahora] = useState(() => Date.now());
  const vence = venceEn(datos.updatedAt);
  const vencida = vence.getTime() <= ahora;
  // Una confirmación a la vez: con la de «Aplicar» abierta, «Descartar» no se ve, y al revés.
  const [abierta, setAbierta] = useState<'aplicar' | 'descartar' | null>(null);

  if (errores.length > 0) {
    return (
      <>
        <Aviso tono="error" titulo="El archivo tiene errores: no se puede aplicar">
          Corríjalos en el Excel y súbalo otra vez. No se cambió nada.
        </Aviso>
        <TablaProblemas titulo="Errores por fila" problemas={errores} />
        <div className="flex flex-wrap gap-3">
          <SubirOtra />
          <Descartar id={datos.id} alCambiar={alCambiar} />
        </div>
      </>
    );
  }
  if (!vista) {
    return <Aviso tono="error">No llegó la vista previa. Vuelva a cargar la página.</Aviso>;
  }
  return (
    <>
      <Tarjeta>
        <h2 className="text-lg font-semibold text-neutral-900">Resumen</h2>
        {vista.hoja || vista.titulo ? (
          <p className="mt-1 text-sm text-neutral-700">
            {vista.hoja ? `Hoja «${vista.hoja}»` : ''}
            {vista.hoja && vista.titulo ? ', ' : ''}
            {vista.titulo ? `título «${vista.titulo}»` : ''}.
          </p>
        ) : null}
        <Conteos resumen={vista.resumen} tipo={datos.tipo} />
      </Tarjeta>

      {vista.avisos.length > 0 ? (
        <TablaProblemas titulo="Avisos (no impiden aplicar)" problemas={vista.avisos} />
      ) : null}

      <TablaCambios vista={vista} tipo={datos.tipo} titulo="Lo que cambiaría" />

      <Tarjeta>
        <h2 className="text-lg font-semibold text-neutral-900">Aplicar</h2>
        {vencida ? (
          <p className="mt-2 text-neutral-800">
            La vista previa venció el {fechaHora(vence.toISOString())}: suba el archivo otra vez.
          </p>
        ) : (
          <>
            <p className="mt-2 text-neutral-800">
              Puede aplicarla hasta el {fechaHora(vence.toISOString())}. Si los datos cambiaron
              desde que se revisó el archivo, no se aplica y hay que subirlo otra vez.
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              {abierta !== 'descartar' ? (
                <Aplicar
                  datos={datos}
                  resumen={vista.resumen}
                  alCambiar={alCambiar}
                  alAbrir={(si) => setAbierta(si ? 'aplicar' : null)}
                />
              ) : null}
              {abierta !== 'aplicar' ? (
                <Descartar
                  id={datos.id}
                  alCambiar={alCambiar}
                  alAbrir={(si) => setAbierta(si ? 'descartar' : null)}
                />
              ) : null}
            </div>
          </>
        )}
        {vencida ? (
          <div className="mt-4">
            <SubirOtra />
          </div>
        ) : null}
      </Tarjeta>
    </>
  );
}

function Conteos({ resumen, tipo }: { resumen: ResumenImportacion; tipo: TipoImportacion }) {
  const quitados = nombreQuitados(tipo);
  const filas: [string, number][] = [
    ['Filas leídas', resumen.filas],
    ['Nuevos', resumen.nuevos],
    ['Modificados', resumen.modificados],
    ['Sin cambios', resumen.sinCambios],
    [quitados.charAt(0).toUpperCase() + quitados.slice(1), resumen.quitados],
  ];
  if (resumen.correosCambiados !== undefined) {
    filas.push(['Correos que cambian', resumen.correosCambiados]);
  }
  return (
    <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {filas.map(([nombre, valor]) => (
        <div key={nombre} className="rounded-md border border-neutral-300 px-3 py-2">
          <dt className="text-sm text-neutral-700">{nombre}</dt>
          <dd className="text-xl font-semibold text-neutral-900 tabular-nums">{numero(valor)}</dd>
        </div>
      ))}
    </dl>
  );
}

function ResumenResultado({
  resultado,
  tipo,
}: {
  resultado: ResultadoImportacion | null;
  tipo: TipoImportacion;
}) {
  if (!resultado) return null;
  const partes = [
    ['nuevos', resultado.nuevos],
    ['modificados', resultado.modificados],
    ['sin cambios', resultado.sinCambios],
    [nombreQuitados(tipo), resultado.quitados],
  ] as const;
  return (
    <div className="flex flex-col gap-1">
      <p>
        {partes
          .filter(([, valor]) => valor !== undefined)
          .map(([nombre, valor]) => `${numero(valor ?? 0)} ${nombre}`)
          .join(' · ')}
        .
      </p>
      {tipo === 'STOCK' && resultado.movimientos !== undefined ? (
        <p>Movimientos de inventario registrados: {numero(resultado.movimientos)}.</p>
      ) : null}
      {tipo === 'CLIENTES' && resultado.sesionesCerradas !== undefined ? (
        <p>
          Sesiones de clientes cerradas por cambio de lista o de correo, o por desactivación:{' '}
          {numero(resultado.sesionesCerradas)}.
        </p>
      ) : null}
    </div>
  );
}

function TablaProblemas({
  titulo,
  problemas,
}: {
  titulo: string;
  problemas: ProblemaImportacion[];
}) {
  return (
    <Tabla titulo={titulo} tituloVisible>
      <Encabezado>
        <th scope="col" className={TH}>
          Fila
        </th>
        <th scope="col" className={TH}>
          Detalle
        </th>
      </Encabezado>
      <tbody>
        {problemas.map((problema, indice) => (
          <tr key={indice} className={FILA}>
            <th scope="row" className={`${TD} text-left font-normal whitespace-nowrap`}>
              {problema.fila === null ? 'Todo el archivo' : `Fila ${numero(problema.fila)}`}
            </th>
            <td className={TD}>{problema.mensaje}</td>
          </tr>
        ))}
      </tbody>
    </Tabla>
  );
}

/** Los campos que cambian, como se leen: «Precio: de $1.000 a $1.200». */
function DetalleCambio({ cambio }: { cambio: CambioImportacion }) {
  const campos = Object.entries(cambio.campos);
  if (campos.length === 0) {
    return <>{cambio.accion === 'nuevo' ? 'Se crea.' : 'Sin detalle.'}</>;
  }
  return (
    <ul className="flex flex-col gap-0.5">
      {campos.map(([campo, valores]) => (
        <li key={campo}>
          <span className="font-medium">{nombreCampo(campo)}:</span>{' '}
          {valores === null
            ? cambio.accion === 'nuevo'
              ? 'dato personal: no se muestra'
              : 'cambia (dato personal: no se muestra)'
            : cambio.accion === 'nuevo'
              ? textoValor(campo, valores.despues)
              : `de ${textoValor(campo, valores.antes)} a ${textoValor(campo, valores.despues)}`}
        </li>
      ))}
    </ul>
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

  // Tras «Mostrar más», el foco pasa a la primera fila agregada (si no, se queda en el botón,
  // que ya bajó, y el teclado tendría que recorrer lo anterior).
  useEffect(() => {
    if (desde !== null) primeraNueva.current?.focus();
  }, [desde]);

  if (vista.cambios.length === 0 && vista.cambiosOmitidos === 0) {
    return (
      <Tarjeta>
        <h2 className="text-lg font-semibold text-neutral-900">{titulo}</h2>
        <p className="mt-2 text-neutral-800">Nada cambia: el archivo coincide con lo que hay.</p>
      </Tarjeta>
    );
  }

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold text-neutral-900">{titulo}</h2>
      <div className="max-w-xs">
        <Selector
          etiqueta="Mostrar"
          value={accion}
          vacia="Todos los cambios"
          opciones={[
            ['nuevo', 'Solo nuevos'],
            ['modificado', 'Solo modificados'],
            ['quitado', `Solo ${nombreQuitados(tipo)}`],
          ]}
          onChange={(evento) => {
            setAccion(evento.target.value as AccionCambio | '');
            setVisibles(CAMBIOS_POR_TANDA);
            setDesde(null);
          }}
        />
      </div>
      <p className="text-sm text-neutral-700">
        {`Se muestran ${numero(mostrados.length)} de ${numero(filtrados.length)}.`}
        {vista.cambiosOmitidos > 0
          ? ` Otros ${numero(vista.cambiosOmitidos)} cambios no se listan aquí, pero cuentan en el resumen y ${aplicada ? 'se aplicaron' : 'se aplican'}.`
          : ''}
      </p>
      <Tabla titulo={titulo}>
        <Encabezado>
          <th scope="col" className={TH}>
            Fila
          </th>
          <th scope="col" className={TH}>
            Cambio
          </th>
          <th scope="col" className={TH}>
            {QUE_SE_CAMBIA[tipo]}
          </th>
          <th scope="col" className={TH}>
            Detalle
          </th>
        </Encabezado>
        <tbody>
          {mostrados.length === 0 ? (
            <tr>
              <td colSpan={4} className={`${TD} py-6 text-center text-neutral-700`}>
                No hay cambios de este tipo.
              </td>
            </tr>
          ) : null}
          {mostrados.map((cambio, indice) => (
            <tr
              key={`${cambio.accion}-${cambio.fila ?? 'x'}-${cambio.id ?? ''}-${indice}`}
              className={FILA}
            >
              {/* El foco tras «Mostrar más» va a la celda de cabecera de la fila: los lectores
                  de pantalla la anuncian, y el contorno se ve. */}
              <th
                scope="row"
                ref={indice === desde ? primeraNueva : undefined}
                tabIndex={indice === desde ? -1 : undefined}
                className={`${TD} text-left font-normal whitespace-nowrap focus:outline-2 focus:-outline-offset-2 focus:outline-sky-700`}
              >
                {textoFila(cambio.fila)}
              </th>
              <td className={TD}>{nombreAccion(cambio.accion, tipo)}</td>
              <td className={`${TD} break-words`}>{cambio.etiqueta || 'Sin nombre'}</td>
              <td className={TD}>
                <DetalleCambio cambio={cambio} />
              </td>
            </tr>
          ))}
        </tbody>
      </Tabla>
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

function Aplicar({
  datos,
  resumen,
  alCambiar,
  alAbrir,
}: {
  datos: ImportacionDetalle;
  resumen: ResumenImportacion;
  alCambiar: AlCambiar;
  alAbrir: (abierta: boolean) => void;
}) {
  const { pedir } = useSesion();
  const envio = useEnvio();
  const [confirmando, setConfirmando] = useState(false);
  const boton = useRef<HTMLButtonElement>(null);
  const reautenticar = pideReautenticacion(datos.tipo, datos.modo);
  const correos = resumen.correosCambiados ?? 0;

  function abrir(si: boolean) {
    setConfirmando(si);
    alAbrir(si);
  }
  function cerrarConFoco() {
    abrir(false);
    requestAnimationFrame(() => boton.current?.focus());
  }

  async function aplicar() {
    await envio.ejecutar(async () => {
      try {
        await pedir(`importaciones/${segmento(datos.id)}/aplicar`, {
          metodo: 'POST',
          accion: 'aplicar la importación',
        });
        abrir(false);
        alCambiar(null);
      } catch (error) {
        cerrarConFoco();
        alCambiar(resultadoDeError(error));
      }
    });
  }

  if (confirmando) {
    return (
      <Confirmacion
        titulo="¿Aplicar la importación?"
        textoConfirmar="Aplicar"
        textoOcupado="Aplicando…"
        ocupado={envio.ocupado}
        peligro={resumen.quitados > 0}
        alConfirmar={() => void aplicar()}
        alCancelar={cerrarConFoco}
      >
        <p>
          {`${numero(resumen.nuevos)} nuevos, ${numero(resumen.modificados)} modificados y ${numero(resumen.quitados)} ${nombreQuitados(datos.tipo)}.`}{' '}
          No se puede deshacer desde aquí.
        </p>
        {correos > 0 ? (
          <p className="mt-1">
            {correos === 1
              ? 'Cambia el correo de 1 cliente: sus cotizaciones y el aviso de contraseña irán al correo nuevo.'
              : `Cambia el correo de ${numero(correos)} clientes: sus cotizaciones y el aviso de contraseña irán al correo nuevo.`}
          </p>
        ) : null}
        {reautenticar ? (
          <p className="mt-1">
            Antes le pediremos su contraseña y un código de la app autenticadora.
          </p>
        ) : null}
      </Confirmacion>
    );
  }
  return (
    <Boton ref={boton} onClick={() => abrir(true)}>
      Aplicar la importación
    </Boton>
  );
}

function Descartar({
  id,
  alCambiar,
  alAbrir,
}: {
  id: string;
  alCambiar: AlCambiar;
  alAbrir?: (abierta: boolean) => void;
}) {
  const { pedir } = useSesion();
  const envio = useEnvio();
  const [confirmando, setConfirmando] = useState(false);
  const boton = useRef<HTMLButtonElement>(null);

  function abrir(si: boolean) {
    setConfirmando(si);
    alAbrir?.(si);
  }
  function cerrarConFoco() {
    abrir(false);
    requestAnimationFrame(() => boton.current?.focus());
  }

  async function descartar() {
    await envio.ejecutar(async () => {
      try {
        await pedir(`importaciones/${segmento(id)}/cancelar`, { metodo: 'POST' });
        abrir(false);
        // El texto de estado («Cancelada: no se aplicó ningún cambio.») ya lo dice.
        alCambiar(null);
      } catch (error) {
        cerrarConFoco();
        alCambiar(resultadoDeError(error));
      }
    });
  }

  if (confirmando) {
    return (
      <Confirmacion
        titulo="¿Descartar la importación?"
        textoConfirmar="Descartar"
        textoOcupado="Descartando…"
        ocupado={envio.ocupado}
        alConfirmar={() => void descartar()}
        alCancelar={cerrarConFoco}
      >
        <p>No se aplica ningún cambio y el archivo se borra; para importarlo, súbalo otra vez.</p>
      </Confirmacion>
    );
  }
  return (
    <Boton ref={boton} variante="secundario" onClick={() => abrir(true)}>
      Descartar
    </Boton>
  );
}
