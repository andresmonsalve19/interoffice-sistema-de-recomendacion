'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Suspense, useEffect, useId, useRef, useState } from 'react';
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
  MODOS_IMPORTACION,
  nombreCampo,
  pideReautenticacion,
  type ProblemaImportacion,
  type ResultadoImportacion,
  type ResumenImportacion,
  textoFila,
  textoValor,
  TIPOS_IMPORTACION,
  venceEn,
} from '../../../../lib/importaciones';
import { useSesion } from '../../../../lib/sesion';
import { useTitulo } from '../../../../lib/titulo';

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };

/** Cada cuánto se vuelve a preguntar mientras el worker trabaja. */
const ESPERA_SONDEO_MS = 2_000;
/** Cambios que se muestran de una vez; «Mostrar más» agrega otros tantos. */
const CAMBIOS_POR_TANDA = 200;

const TEXTO_ESTADO: Record<Estado, string> = {
  PENDIENTE: 'En cola: el archivo espera su turno para revisarse.',
  VALIDANDO: 'Revisando el archivo…',
  VISTA_PREVIA: 'Lista para revisar.',
  APLICANDO: 'Aplicando los cambios…',
  COMPLETADA: 'Aplicada.',
  FALLIDA: 'Falló.',
  CANCELADA: 'Cancelada.',
};

const ACCIONES: Record<AccionCambio, string> = {
  nuevo: 'Nuevo',
  modificado: 'Modificado',
  quitado: 'Quitado',
};

export default function PaginaImportacion() {
  return (
    <Suspense fallback={<p className="text-neutral-700">Cargando importación…</p>}>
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
  // fijo: una respuesta lenta no se corta con la siguiente). Si falla, para hasta «Reintentar».
  const enCurso = datos !== null && ESTADOS_EN_CURSO.includes(datos.estado);
  useEffect(() => {
    if (!enCurso || cargando || error) return;
    const espera = setTimeout(recargar, ESPERA_SONDEO_MS);
    return () => clearTimeout(espera);
  }, [enCurso, cargando, error, recargar]);

  /** Tras aplicar o descartar: el foco va al estado, que se actualiza solo. */
  function trasCambio(texto: Mensaje | null) {
    setMensaje(texto);
    recargar();
    estadoRef.current?.focus();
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
            <EstadoImportacion estado={datos.estado} />
            <p
              ref={estadoRef}
              role="status"
              tabIndex={-1}
              className="text-sm text-neutral-800 outline-none"
            >
              {TEXTO_ESTADO[datos.estado]}
            </p>
          </div>

          <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />

          <Contenido datos={datos} alCambiar={trasCambio} />
        </>
      ) : null}
    </div>
  );
}

function Contenido({
  datos,
  alCambiar,
}: {
  datos: ImportacionDetalle;
  alCambiar: (mensaje: Mensaje | null) => void;
}) {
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
            <ul className="list-disc pl-5">
              {(datos.errores ?? []).map((problema, indice) => (
                <li key={indice}>{problema.mensaje}</li>
              ))}
            </ul>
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
          {datos.preview ? <TablaCambios vista={datos.preview} titulo="Cambios aplicados" /> : null}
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

function VistaPrevia({
  datos,
  alCambiar,
}: {
  datos: ImportacionDetalle;
  alCambiar: (mensaje: Mensaje | null) => void;
}) {
  const vista = datos.preview;
  const errores = datos.errores ?? [];
  // La hora de abrir la página basta: la API revisa la vigencia al aplicar.
  const [ahora] = useState(() => Date.now());
  const vence = venceEn(datos.updatedAt);
  const vencida = vence.getTime() <= ahora;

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
        <Conteos resumen={vista.resumen} />
      </Tarjeta>

      {vista.avisos.length > 0 ? (
        <TablaProblemas titulo="Avisos (no impiden aplicar)" problemas={vista.avisos} />
      ) : null}

      <TablaCambios vista={vista} titulo="Lo que cambiaría" />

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
              <Aplicar datos={datos} resumen={vista.resumen} alCambiar={alCambiar} />
              <Descartar id={datos.id} alCambiar={alCambiar} />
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

function Conteos({ resumen }: { resumen: ResumenImportacion }) {
  const filas: [string, number][] = [
    ['Filas leídas', resumen.filas],
    ['Nuevos', resumen.nuevos],
    ['Modificados', resumen.modificados],
    ['Sin cambios', resumen.sinCambios],
    ['Quitados', resumen.quitados],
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
  tipo: ImportacionDetalle['tipo'];
}) {
  if (!resultado) return null;
  const partes = [
    ['nuevos', resultado.nuevos],
    ['modificados', resultado.modificados],
    ['sin cambios', resultado.sinCambios],
    ['quitados', resultado.quitados],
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
          Sesiones de clientes cerradas por cambio de lista o de correo:{' '}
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
              {problema.fila === null ? 'General' : `Fila ${numero(problema.fila)}`}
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
            ? 'cambia (dato personal: no se muestra)'
            : `de ${textoValor(campo, valores.antes)} a ${textoValor(campo, valores.despues)}`}
        </li>
      ))}
    </ul>
  );
}

function TablaCambios({
  vista,
  titulo,
}: {
  vista: NonNullable<ImportacionDetalle['preview']>;
  titulo: string;
}) {
  const [accion, setAccion] = useState<AccionCambio | ''>('');
  const [visibles, setVisibles] = useState(CAMBIOS_POR_TANDA);
  const primeraNueva = useRef<HTMLTableRowElement>(null);
  /** Índice de la primera fila que agregó «Mostrar más», para llevarle el foco. */
  const [desde, setDesde] = useState<number | null>(null);
  const idEstado = useId();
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
    <section aria-labelledby={`${idEstado}-titulo`} className="flex flex-col gap-3">
      <h2 id={`${idEstado}-titulo`} className="text-lg font-semibold text-neutral-900">
        {titulo}
      </h2>
      <div className="max-w-xs">
        <Selector
          etiqueta="Mostrar"
          value={accion}
          vacia="Todos los cambios"
          opciones={[
            ['nuevo', 'Solo nuevos'],
            ['modificado', 'Solo modificados'],
            ['quitado', 'Solo quitados'],
          ]}
          onChange={(evento) => {
            setAccion(evento.target.value as AccionCambio | '');
            setVisibles(CAMBIOS_POR_TANDA);
            setDesde(null);
          }}
        />
      </div>
      <p role="status" className="text-sm text-neutral-700">
        {`Se muestran ${numero(mostrados.length)} de ${numero(filtrados.length)}.`}
        {vista.cambiosOmitidos > 0
          ? ` Otros ${numero(vista.cambiosOmitidos)} cambios no se listan aquí, pero cuentan en el resumen y se aplican.`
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
            Qué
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
              ref={indice === desde ? primeraNueva : undefined}
              tabIndex={indice === desde ? -1 : undefined}
              className={`${FILA} outline-none focus-visible:bg-sky-50`}
            >
              <th scope="row" className={`${TD} text-left font-normal whitespace-nowrap`}>
                {textoFila(cambio.fila)}
              </th>
              <td className={TD}>{ACCIONES[cambio.accion]}</td>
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
            Mostrar {numero(Math.min(CAMBIOS_POR_TANDA, filtrados.length - mostrados.length))} más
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
}: {
  datos: ImportacionDetalle;
  resumen: ResumenImportacion;
  alCambiar: (mensaje: Mensaje | null) => void;
}) {
  const { pedir } = useSesion();
  const envio = useEnvio();
  const [confirmando, setConfirmando] = useState(false);
  const boton = useRef<HTMLButtonElement>(null);
  const reautenticar = pideReautenticacion(datos.tipo, datos.modo);

  async function aplicar() {
    await envio.ejecutar(async () => {
      try {
        await pedir(`importaciones/${segmento(datos.id)}/aplicar`, {
          metodo: 'POST',
          accion: 'aplicar la importación',
        });
        setConfirmando(false);
        alCambiar(null);
      } catch (error) {
        setConfirmando(false);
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
        alCancelar={() => {
          setConfirmando(false);
          requestAnimationFrame(() => boton.current?.focus());
        }}
      >
        <p>
          {`${numero(resumen.nuevos)} nuevos, ${numero(resumen.modificados)} modificados y ${numero(resumen.quitados)} quitados.`}{' '}
          No se puede deshacer desde aquí.
        </p>
        {reautenticar ? (
          <p className="mt-1">
            Antes le pediremos su contraseña y un código de la app autenticadora.
          </p>
        ) : null}
      </Confirmacion>
    );
  }
  return (
    <Boton ref={boton} onClick={() => setConfirmando(true)}>
      Aplicar la importación
    </Boton>
  );
}

function Descartar({
  id,
  alCambiar,
}: {
  id: string;
  alCambiar: (mensaje: Mensaje | null) => void;
}) {
  const { pedir } = useSesion();
  const envio = useEnvio();
  const [confirmando, setConfirmando] = useState(false);
  const boton = useRef<HTMLButtonElement>(null);

  async function descartar() {
    await envio.ejecutar(async () => {
      try {
        await pedir(`importaciones/${segmento(id)}/cancelar`, { metodo: 'POST' });
        setConfirmando(false);
        alCambiar({ texto: 'Se descartó la importación.', tono: 'exito' });
      } catch (error) {
        setConfirmando(false);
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
        alCancelar={() => {
          setConfirmando(false);
          requestAnimationFrame(() => boton.current?.focus());
        }}
      >
        <p>No se aplica ningún cambio y el archivo se borra; para importarlo, súbalo otra vez.</p>
      </Confirmacion>
    );
  }
  return (
    <Boton ref={boton} variante="secundario" onClick={() => setConfirmando(true)}>
      Descartar
    </Boton>
  );
}
