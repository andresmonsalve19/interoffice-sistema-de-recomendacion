'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import {
  BarraFiltros,
  ENLACE,
  Encabezado,
  ErrorCarga,
  FILA,
  SinDato,
  TD,
  TH,
  Tabla,
  valorDe,
} from '../../../componentes/tabla';
import { Aviso, Boton, Campo, FOCO, Selector } from '../../../componentes/ui';
import { mensajeDe } from '../../../lib/api';
import {
  cambios,
  type FilaAuditoria,
  NOMBRE_ENTIDAD,
  nombreEntidad,
  PATRON_ACCION,
  PATRON_ENTIDAD,
  rangoAuditoria,
  type RespuestaAuditoria,
  rutaEntidad,
  valorLegible,
} from '../../../lib/auditoria';
import { fechaHora, numero } from '../../../lib/catalogo';
import { fechasEnOrden } from '../../../lib/conversaciones';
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
}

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
  const filtros = leerFiltros(parametros, DEFINICION);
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
        });
      } catch (error) {
        setErrorMas({ firma, texto: mensajeDe(error) });
      }
    });
  }

  const conActor = filtros.actorId
    ? (filas.find((fila) => fila.actor?.id === filtros.actorId)?.actor?.nombre ??
      'un administrador')
    : null;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-neutral-900">Auditoría</h1>
        <p className="mt-1 text-neutral-700">
          Cada cambio del panel, cada ingreso y cada consulta de una conversación, del más reciente
          al más antiguo. Los registros no se pueden editar ni borrar. Se muestran solo los campos
          que se guardan en la auditoría: nunca contraseñas, claves ni códigos.
        </p>
      </div>

      {conActor ? (
        <p className="text-sm text-neutral-800">
          Solo lo que hizo {conActor}.{' '}
          <Link href={`/auditoria${consulta({ ...filtros, actorId: '' })}`} className={ENLACE}>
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
          const fechas = fechasEnOrden(valorDe(valores, 'desde'), valorDe(valores, 'hasta'));
          router.push(
            `/auditoria${consulta({
              ...fechas,
              entidad: valorDe(valores, 'entidad'),
              accion: valorDe(valores, 'accion').toLowerCase(),
              entidadId: valorDe(valores, 'entidadId'),
              actorId: filtros.actorId,
            })}`,
          );
        }}
      >
        <Campo etiqueta="Desde" name="desde" type="date" defaultValue={filtros.desde} />
        <Campo etiqueta="Hasta" name="hasta" type="date" defaultValue={filtros.hasta} />
        <Selector
          etiqueta="Qué"
          name="entidad"
          vacia="Todo"
          defaultValue={filtros.entidad}
          opciones={Object.entries(NOMBRE_ENTIDAD).sort((a, b) => a[1].localeCompare(b[1], 'es'))}
        />
        <Campo
          etiqueta="Acción exacta"
          name="accion"
          autoComplete="off"
          spellCheck={false}
          placeholder="producto.editado"
          pattern="[a-zA-Z_]+(\.[a-zA-Z_]+)*"
          ayuda="Como aparece en la columna «Acción»."
          defaultValue={filtros.accion}
        />
        <Campo
          etiqueta="Identificador"
          name="entidadId"
          autoComplete="off"
          spellCheck={false}
          maxLength={100}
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
            ? `${numero(filas.length)} ${filas.length === 1 ? 'registro' : 'registros'}${siguiente ? ' (hay más)' : ''}.`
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
                Sobre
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
                <Registro key={fila.id} fila={fila} filtros={filtros} />
              ))}
            </tbody>
          </Tabla>
          {errorMas?.firma === firma ? (
            <Aviso tono="error" titulo="No se pudieron cargar más registros">
              <p>{errorMas.texto}</p>
            </Aviso>
          ) : null}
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
            <p className="text-sm text-neutral-700">No hay registros más antiguos.</p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function Registro({ fila, filtros }: { fila: FilaAuditoria; filtros: Record<string, string> }) {
  const lista = cambios(fila.antes, fila.despues);
  const ficha = rutaEntidad(fila.entidad, fila.entidadId);
  return (
    <tr className={FILA}>
      <th scope="row" className={`${TD} text-left font-normal whitespace-nowrap`}>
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
        <code className="text-xs break-all">{fila.accion}</code>
      </td>
      <td className={TD}>
        {nombreEntidad(fila.entidad)}
        {fila.entidadId ? (
          <span className="block text-xs text-neutral-700">
            {ficha ? (
              <Link href={ficha} className={ENLACE}>
                <code className="break-all">{fila.entidadId}</code>
                <span className="sr-only">: abrir la ficha</span>
              </Link>
            ) : (
              <code className="break-all">{fila.entidadId}</code>
            )}
          </span>
        ) : null}
      </td>
      <td className={`${TD} min-w-64`}>
        {lista.length === 0 ? (
          <SinDato texto="Sin cambios de datos" />
        ) : (
          <details>
            <summary className={`cursor-pointer text-sky-800 underline underline-offset-2 ${FOCO}`}>
              {numero(lista.length)} {lista.length === 1 ? 'campo' : 'campos'}
              {fila.antes === null ? ' (nuevo)' : fila.despues === null ? ' (borrado)' : ''}
            </summary>
            <dl className="mt-2 flex flex-col gap-1.5">
              {lista.map((cambio) => (
                <div key={cambio.campo}>
                  <dt className="text-xs font-semibold text-neutral-900">{cambio.campo}</dt>
                  <dd className="text-xs break-all text-neutral-800">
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
                        <ins className="no-underline">{valorLegible(cambio.despues)}</ins>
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
