'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useId, useRef, useState } from 'react';
import { EncabezadoPagina } from '../../../componentes/pagina';
import {
  BarraFiltros,
  ENLACE,
  ENLACE_SUELTO,
  Encabezado,
  ErrorCarga,
  FILA,
  SinDato,
  TD,
  TH,
  Tabla,
  valorDe,
} from '../../../componentes/tabla';
import { Boton, Campo, FOCO, RegionMensaje, Selector } from '../../../componentes/ui';
import { mensajeDe } from '../../../lib/api';
import {
  cambios,
  type FilaAuditoria,
  NOMBRE_ACCION,
  NOMBRE_ENTIDAD,
  nombreAccion,
  nombreCampo,
  nombreEntidad,
  PATRON_ACCION,
  PATRON_ENTIDAD,
  rangoAuditoria,
  type RespuestaAuditoria,
  rutaEntidad,
  valorLegible,
} from '../../../lib/auditoria';
import { fechaHora24, numero } from '../../../lib/catalogo';
import {
  AVISO_FECHAS,
  conFechasEnOrden,
  type EstadoVenta,
  type MotivoPerdida,
  NOMBRE_MOTIVO_PERDIDA,
  NOMBRE_VENTA,
} from '../../../lib/conversaciones';
import { useConsulta, useEnvio } from '../../../lib/datos';
import { consulta, leerFiltros } from '../../../lib/filtros';
import { useSesion } from '../../../lib/sesion';

const LIMITE = 50;
const DEFINICION = {
  desde: 'fecha',
  hasta: 'fecha',
  entidad: PATRON_ENTIDAD,
  accion: PATRON_ACCION,
  entidadId: /^[^\s]{1,100}$/,
  actorId: 'uuid',
} as const;

/** Lo que se cargó con «Ver más», para los filtros con que se pidió. */
interface Mas {
  firma: string;
  filas: FilaAuditoria[];
  siguiente: string | null;
  /** Cuántas filas trajo el último «Ver más», para decirlo en el estado. */
  ultimas: number;
}

const OPCIONES_ACCION = Object.entries(NOMBRE_ACCION).sort((a, b) =>
  a[1].localeCompare(b[1], 'es'),
);
const OPCIONES_ENTIDAD = Object.entries(NOMBRE_ENTIDAD).sort((a, b) =>
  a[1].localeCompare(b[1], 'es'),
);

export default function PaginaAuditoria() {
  return (
    <Suspense fallback={<p className="text-suave">Cargando la auditoría…</p>}>
      <Auditoria />
    </Suspense>
  );
}

function Auditoria() {
  const router = useRouter();
  const parametros = useSearchParams();
  const { pedir } = useSesion();
  const { filtros, intercambiadas } = conFechasEnOrden(leerFiltros(parametros, DEFINICION));
  const ruta = `auditoria${consulta({
    ...rangoAuditoria(filtros.desde, filtros.hasta),
    entidad: filtros.entidad,
    accion: filtros.accion,
    entidadId: filtros.entidadId,
    actorId: filtros.actorId,
    limite: LIMITE,
  })}`;
  const primera = useConsulta<RespuestaAuditoria>(ruta);
  const [mas, setMas] = useState<Mas | null>(null);
  const [errorMas, setErrorMas] = useState<{ firma: string; texto: string } | null>(null);
  const envio = useEnvio();
  // Tras «Ver más», el foco va a la primera fila nueva; si no llegó ninguna, al aviso del final.
  const [enfocar, setEnfocar] = useState<string | null>(null);
  const finalRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (enfocar === FIN) finalRef.current?.focus();
  }, [enfocar]);

  // Lo cargado con «Ver más» vale solo para estos filtros y esta primera página.
  const firma = `${ruta}|${primera.datos?.filas[0]?.id ?? ''}`;
  const extra = mas?.firma === firma ? mas : null;
  const filas = [...(primera.datos?.filas ?? []), ...(extra?.filas ?? [])];
  const siguiente = extra ? extra.siguiente : (primera.datos?.siguiente ?? null);

  function verMas() {
    if (!siguiente) return;
    const cursor = siguiente;
    void envio.ejecutar(async () => {
      setErrorMas(null);
      try {
        const respuesta = await pedir<RespuestaAuditoria>(
          `${ruta}&cursor=${encodeURIComponent(cursor)}`,
        );
        setMas({
          firma,
          filas: [...(extra?.filas ?? []), ...respuesta.filas],
          siguiente: respuesta.siguiente,
          ultimas: respuesta.filas.length,
        });
        setEnfocar(respuesta.filas[0]?.id ?? FIN);
      } catch (error) {
        setErrorMas({ firma, texto: mensajeDe(error) });
      }
    });
  }

  const accionDesconocida = filtros.accion && !(filtros.accion in NOMBRE_ACCION);
  const opcionesAccion = accionDesconocida
    ? [...OPCIONES_ACCION, [filtros.accion, filtros.accion] as [string, string]]
    : OPCIONES_ACCION;

  const conActor = filtros.actorId
    ? (filas.find((fila) => fila.actor?.id === filtros.actorId)?.actor?.nombre ??
      'un administrador')
    : null;

  return (
    <div className="flex flex-col gap-[18px]">
      <EncabezadoPagina
        titulo="Auditoría"
        descripcion="Cada cambio del panel, cada ingreso y cada consulta de una conversación, una cotización o una página de retroalimentación, del más reciente al más antiguo. Los registros no se pueden editar ni borrar. Se muestran solo los campos que se guardan en la auditoría: nunca contraseñas, claves ni códigos."
      />

      {conActor ? (
        <p className="flex flex-wrap items-center gap-x-4 text-sm text-tinta">
          <span>Solo lo que hizo {conActor}.</span>
          <Link
            href={`/auditoria${consulta({ ...filtros, actorId: '' })}`}
            className={ENLACE_SUELTO}
          >
            Ver lo de todos
          </Link>
        </p>
      ) : null}

      <BarraFiltros
        nombre="la auditoría"
        valores={filtros}
        enVivo
        alFiltrar={(valores, { reemplazar }) => {
          // Si las fechas van al revés, la página las ordena al leerlas y lo dice.
          const destino = `/auditoria${consulta({
            entidad: valorDe(valores, 'entidad'),
            accion: valorDe(valores, 'accion'),
            entidadId: valorDe(valores, 'entidadId'),
            desde: valorDe(valores, 'desde'),
            hasta: valorDe(valores, 'hasta'),
            // Quién no es un campo del formulario: se conserva el de la dirección.
            actorId: filtros.actorId,
          })}`;
          if (reemplazar) router.replace(destino, { scroll: false });
          else router.push(destino, { scroll: false });
        }}
      >
        <div className="min-w-[210px]">
          <Selector
            etiqueta="Tipo de registro"
            name="entidad"
            vacia="Todos"
            defaultValue={filtros.entidad}
            opciones={OPCIONES_ENTIDAD}
          />
        </div>
        <div className="min-w-[210px]">
          <Selector
            etiqueta="Acción"
            name="accion"
            vacia="Todas"
            defaultValue={filtros.accion}
            opciones={opcionesAccion}
          />
        </div>
        <div className="min-w-[260px]">
          <Campo
            etiqueta="Identificador"
            name="entidadId"
            autoComplete="off"
            spellCheck={false}
            maxLength={100}
            ayuda="El código que aparece bajo el elemento, en la columna «Elemento»."
            defaultValue={filtros.entidadId}
          />
        </div>
        {/* No están en el diseño; el usuario pidió conservarlas (docs/11 §5, etapa 6). */}
        <Campo etiqueta="Desde" name="desde" type="date" defaultValue={filtros.desde} />
        <Campo etiqueta="Hasta" name="hasta" type="date" defaultValue={filtros.hasta} />
      </BarraFiltros>

      {primera.error ? (
        <ErrorCarga
          mensaje={primera.error}
          alReintentar={primera.recargar}
          desactualizado={primera.datos !== null}
        />
      ) : null}
      {/* Diseño `.candado`: el conteo junto a un candado, porque nada se puede cambiar. */}
      <p className="flex items-center gap-2.5 text-sm text-suave">
        <Candado />
        <span>
          <span role="status">
            {primera.cargando
              ? 'Cargando la auditoría…'
              : primera.datos
                ? `${
                    extra
                      ? `Se cargaron ${numero(extra.ultimas)} registros más; van ${numero(filas.length)}`
                      : `${numero(filas.length)} ${filas.length === 1 ? 'registro' : 'registros'}`
                  }${siguiente ? ' (hay más antiguos)' : ''}.${intercambiadas ? AVISO_FECHAS : ''}`
                : ''}
          </span>
          {/* Fuera de la región viva: no se repite cada vez que se filtra. */}
          {primera.datos && !primera.cargando
            ? ' Los registros no se pueden editar ni borrar.'
            : null}
        </span>
      </p>

      {primera.datos ? (
        <>
          <Tabla titulo="Registros de auditoría" ocupada={primera.cargando} anchoMinimo={1000}>
            <Encabezado>
              <th scope="col" className={`${TH} w-[13%]`}>
                Fecha
              </th>
              <th scope="col" className={`${TH} w-[15%]`}>
                Quién
              </th>
              <th scope="col" className={`${TH} w-[19%]`}>
                Acción
              </th>
              <th scope="col" className={`${TH} w-[21%]`}>
                Elemento
              </th>
              <th scope="col" className={`${TH} w-[20%]`}>
                Cambios
              </th>
              <th scope="col" className={`${TH} w-[12%]`}>
                IP
              </th>
            </Encabezado>
            <tbody>
              {filas.length === 0 ? (
                <tr>
                  <td colSpan={6} className={`${TD} py-6! text-center text-suave!`}>
                    No hay registros con estos filtros.
                  </td>
                </tr>
              ) : null}
              {filas.map((fila) => (
                <Registro
                  key={fila.id}
                  fila={fila}
                  filtros={filtros}
                  enfocar={enfocar === fila.id}
                />
              ))}
            </tbody>
          </Tabla>
          <RegionMensaje
            mensaje={
              errorMas?.firma === firma
                ? `No se pudieron cargar más registros: ${errorMas.texto} Vuelva a intentarlo con «Cargar más antiguos».`
                : null
            }
          />
          {siguiente ? (
            <div>
              <Boton
                variante="secundario"
                ocupado={envio.ocupado}
                textoOcupado="Cargando…"
                onClick={verMas}
              >
                Cargar más antiguos
              </Boton>
            </div>
          ) : filas.length > 0 ? (
            <p ref={finalRef} tabIndex={-1} className={`text-sm text-suave ${FOCO}`}>
              No hay registros más antiguos.
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** Marca de «enfocar el aviso del final» (no es el id de ninguna fila). */
const FIN = '__fin__';

function Registro({
  fila,
  filtros,
  enfocar,
}: {
  fila: FilaAuditoria;
  filtros: Record<string, string>;
  enfocar: boolean;
}) {
  const lista = cambios(fila.antes, fila.despues);
  const ficha = rutaEntidad(fila.entidad, fila.entidadId);
  const celdaRef = useRef<HTMLTableCellElement>(null);
  useEffect(() => {
    if (enfocar) celdaRef.current?.focus();
  }, [enfocar]);
  return (
    <tr className={FILA}>
      <td ref={celdaRef} tabIndex={-1} className={`${TD} cifra whitespace-nowrap ${FOCO}`}>
        {fechaHora24(fila.fecha)}
      </td>
      <td className={TD}>
        {fila.actor ? (
          <Link
            href={`/auditoria${consulta({ ...filtros, actorId: fila.actor.id })}`}
            className={ENLACE}
          >
            {fila.actor.nombre}
            <span className="sr-only">: ver solo lo que hizo</span>
          </Link>
        ) : (
          'Sistema o cliente'
        )}
      </td>
      <th scope="row" className={`${TD} text-left font-semibold`}>
        {nombreAccion(fila.accion)}
        {fila.accion in NOMBRE_ACCION ? null : (
          <span className="sr-only"> (acción sin nombre en el panel)</span>
        )}
      </th>
      <td className={TD}>
        {nombreEntidad(fila.entidad)}
        {fila.entidadId ? (
          <span className={`block ${MONO}`}>
            {ficha ? (
              <Link href={ficha} className={ENLACE}>
                <code className="wrap-anywhere">{fila.entidadId}</code>
                <span className="sr-only">: abrir la ficha</span>
              </Link>
            ) : (
              <code className="wrap-anywhere">{fila.entidadId}</code>
            )}
          </span>
        ) : null}
      </td>
      <td className={TD}>
        {lista.length === 0 ? (
          <span className="text-[13px] text-suave">Sin cambios de datos</span>
        ) : (
          <Cambios fila={fila} lista={lista} />
        )}
      </td>
      <td className={`${TD} whitespace-nowrap`}>
        {fila.ip ? <code className={MONO}>{fila.ip}</code> : <SinDato texto="Sin IP" />}
      </td>
    </tr>
  );
}

/** Diseño `.mono`: los códigos y la IP. */
const MONO = 'font-mono text-[13px] text-suave';

/**
 * Diseño: «N cambios» abre la caja `.cambio` con cada campo, su valor de antes tachado en rojo y
 * el de después en verde; «Ocultar los cambios» la cierra.
 */
function Cambios({ fila, lista }: { fila: FilaAuditoria; lista: ReturnType<typeof cambios> }) {
  const [abierta, setAbierta] = useState(false);
  const id = useId();
  // Diseño: «1 cambio». Si el registro es nuevo o borrado, lo dice cada campo al abrirlo.
  const resumen = `${numero(lista.length)} ${lista.length === 1 ? 'cambio' : 'cambios'}`;
  return (
    <>
      <button
        type="button"
        aria-expanded={abierta}
        aria-controls={id}
        onClick={() => setAbierta((valor) => !valor)}
        className={`inline-flex min-h-11 cursor-pointer items-center rounded-sm font-bold text-indigo underline underline-offset-3 hover:text-indigo-osc ${FOCO}`}
      >
        {abierta ? 'Ocultar los cambios' : resumen}
        <span className="sr-only">
          {' '}
          de «{nombreAccion(fila.accion)}», {fechaHora24(fila.fecha)}
        </span>
      </button>
      <dl
        id={id}
        hidden={!abierta}
        className="flex flex-col gap-1.5 rounded-lg border border-filete bg-sol px-3.5 py-3"
      >
        {lista.map((cambio) => (
          <div key={cambio.campo} className="flex flex-col gap-0.5 text-sm">
            <dt className="font-bold text-tinta">{nombreCampo(cambio.campo)}</dt>
            <dd className="wrap-anywhere text-tinta">
              {fila.antes === null ? (
                <>
                  Nuevo:{' '}
                  <span className="font-semibold text-ok-texto">
                    {valorVisible(fila.entidad, cambio.campo, cambio.despues)}
                  </span>
                </>
              ) : fila.despues === null ? (
                <>
                  Borrado:{' '}
                  <del className="text-error-texto decoration-error-texto/40">
                    {valorVisible(fila.entidad, cambio.campo, cambio.antes)}
                  </del>
                </>
              ) : (
                <>
                  Antes:{' '}
                  <del className="text-error-texto decoration-error-texto/40">
                    {valorVisible(fila.entidad, cambio.campo, cambio.antes)}
                  </del>
                  . Después:{' '}
                  <ins className="font-semibold text-ok-texto no-underline">
                    {valorVisible(fila.entidad, cambio.campo, cambio.despues)}
                  </ins>
                </>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}

/** Como `valorLegible`, pero los valores de la venta con los nombres del panel («Ganada»). */
function valorVisible(entidad: string, campo: string, valor: unknown): string {
  if (entidad === 'Quote' && typeof valor === 'string') {
    if (campo === 'estado' && valor in NOMBRE_VENTA) return NOMBRE_VENTA[valor as EstadoVenta];
    if (campo === 'motivo' && valor in NOMBRE_MOTIVO_PERDIDA) {
      return NOMBRE_MOTIVO_PERDIDA[valor as MotivoPerdida];
    }
  }
  return valorLegible(valor);
}

function Candado() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="size-[18px] flex-none"
    >
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}
