'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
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
import { fechaHora, numero } from '../../../lib/catalogo';
import { AVISO_FECHAS, conFechasEnOrden } from '../../../lib/conversaciones';
import { useConsulta, useEnvio } from '../../../lib/datos';
import { consulta, hayFiltros, leerFiltros } from '../../../lib/filtros';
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
    <Suspense fallback={<p className="text-neutral-700">Cargando la auditoría…</p>}>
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
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-neutral-900">Auditoría</h1>
        <p className="mt-1 text-neutral-700">
          Cada cambio del panel, cada ingreso y cada consulta de una conversación, una cotización o
          una página de retroalimentación, del más reciente al más antiguo. Los registros no se
          pueden editar ni borrar. Se muestran solo los campos que se guardan en la auditoría: nunca
          contraseñas, claves ni códigos.
        </p>
      </div>

      {conActor ? (
        <p className="flex flex-wrap items-center gap-x-4 text-sm text-neutral-800">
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
        hrefLimpiar="/auditoria"
        hayFiltros={hayFiltros(filtros)}
        alFiltrar={(valores) => {
          // Si van al revés, la página las ordena al leerlas y lo dice.
          router.push(
            `/auditoria${consulta({
              desde: valorDe(valores, 'desde'),
              hasta: valorDe(valores, 'hasta'),
              entidad: valorDe(valores, 'entidad'),
              accion: valorDe(valores, 'accion'),
              entidadId: valorDe(valores, 'entidadId'),
              actorId: filtros.actorId,
            })}`,
          );
        }}
      >
        <Campo etiqueta="Desde" name="desde" type="date" defaultValue={filtros.desde} />
        <Campo etiqueta="Hasta" name="hasta" type="date" defaultValue={filtros.hasta} />
        <Selector
          etiqueta="Tipo de registro"
          name="entidad"
          vacia="Todos"
          defaultValue={filtros.entidad}
          opciones={OPCIONES_ENTIDAD}
        />
        <Selector
          etiqueta="Acción"
          name="accion"
          vacia="Todas"
          defaultValue={filtros.accion}
          opciones={opcionesAccion}
        />
        <Campo
          etiqueta="Identificador"
          name="entidadId"
          autoComplete="off"
          spellCheck={false}
          maxLength={100}
          ayuda="El código que aparece bajo el elemento, en la columna «Elemento»."
          defaultValue={filtros.entidadId}
        />
      </BarraFiltros>

      {primera.error ? (
        <ErrorCarga
          mensaje={primera.error}
          alReintentar={primera.recargar}
          desactualizado={primera.datos !== null}
        />
      ) : null}
      <p role="status" className="text-sm text-neutral-700">
        {primera.cargando
          ? 'Cargando la auditoría…'
          : primera.datos
            ? `${
                extra
                  ? `Se cargaron ${numero(extra.ultimas)} registros más; van ${numero(filas.length)}`
                  : `${numero(filas.length)} ${filas.length === 1 ? 'registro' : 'registros'}`
              }${siguiente ? ' (hay más)' : ''}.${
                primera.error ? ' No se pudo actualizar; se muestran los datos anteriores.' : ''
              }${intercambiadas ? AVISO_FECHAS : ''}`
            : ''}
      </p>

      {primera.datos ? (
        <>
          <Tabla titulo="Registros de auditoría" ocupada={primera.cargando}>
            <Encabezado>
              <th scope="col" className={TH}>
                Fecha
              </th>
              <th scope="col" className={TH}>
                Quién
              </th>
              <th scope="col" className={TH}>
                Acción
              </th>
              <th scope="col" className={TH}>
                Elemento
              </th>
              <th scope="col" className={TH}>
                Cambios
              </th>
              <th scope="col" className={TH}>
                IP
              </th>
            </Encabezado>
            <tbody>
              {filas.length === 0 ? (
                <tr>
                  <td colSpan={6} className={`${TD} py-6 text-center text-neutral-700`}>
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
                ? `No se pudieron cargar más registros: ${errorMas.texto} Vuelva a intentarlo con «Ver ${numero(LIMITE)} más».`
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
                Ver {numero(LIMITE)} más
              </Boton>
            </div>
          ) : filas.length > 0 ? (
            <p ref={finalRef} tabIndex={-1} className={`text-sm text-neutral-700 ${FOCO}`}>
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
      <th
        ref={celdaRef}
        tabIndex={-1}
        scope="row"
        className={`${TD} text-left font-normal whitespace-nowrap ${FOCO}`}
      >
        {fechaHora(fila.fecha)}
      </th>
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
      <td className={TD}>
        {nombreAccion(fila.accion)}
        {fila.accion in NOMBRE_ACCION ? null : (
          <span className="sr-only"> (acción sin nombre en el panel)</span>
        )}
      </td>
      <td className={TD}>
        {nombreEntidad(fila.entidad)}
        {fila.entidadId ? (
          <span className="block text-xs text-neutral-700">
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
      <td className={`${TD} min-w-64`}>
        {lista.length === 0 ? (
          <SinDato texto="Sin cambios de datos" />
        ) : (
          <details>
            <summary
              className={`min-h-11 cursor-pointer py-2 text-sky-800 underline underline-offset-2 ${FOCO}`}
            >
              {numero(lista.length)} {lista.length === 1 ? 'campo' : 'campos'}
              {fila.antes === null ? ' (nuevo)' : fila.despues === null ? ' (borrado)' : ''}
            </summary>
            <dl className="mt-2 flex flex-col gap-1.5">
              {lista.map((cambio) => (
                <div key={cambio.campo}>
                  <dt className="text-xs font-semibold text-neutral-900">
                    {nombreCampo(cambio.campo)}
                  </dt>
                  <dd className="text-xs wrap-anywhere text-neutral-800">
                    {fila.antes === null ? (
                      valorLegible(cambio.despues)
                    ) : fila.despues === null ? (
                      valorLegible(cambio.antes)
                    ) : (
                      <>
                        <span className="sr-only">Antes: </span>
                        <del className="text-neutral-700">{valorLegible(cambio.antes)}</del>
                        <span aria-hidden="true"> → </span>
                        <span className="sr-only">. Después: </span>
                        <ins className="font-medium no-underline">
                          {valorLegible(cambio.despues)}
                        </ins>
                      </>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </details>
        )}
      </td>
      <td className={`${TD} whitespace-nowrap`}>
        {fila.ip ? <code className="text-xs">{fila.ip}</code> : <SinDato texto="Sin IP" />}
      </td>
    </tr>
  );
}
