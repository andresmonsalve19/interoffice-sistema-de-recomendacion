'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { EncabezadoPagina, Seccion } from '../../../componentes/pagina';
import {
  BarraFiltros,
  ENLACE_FILA,
  ErrorCarga,
  Paginacion,
  valorDe,
} from '../../../componentes/tabla';
import { AYUDA, Campo, Selector } from '../../../componentes/ui';
import { fechaHora24, numero, type Pagina } from '../../../lib/catalogo';
import {
  AVISO_FECHAS,
  conFechasEnOrden,
  NOMBRE_RETRO,
  type RetroFila,
} from '../../../lib/conversaciones';
import { useConsulta } from '../../../lib/datos';
import { consulta, leerFiltros, leerPagina } from '../../../lib/filtros';
import { porcentaje } from '../../../lib/gasto';

const POR_PAGINA = 50;
const DEFINICION = {
  valor: Object.keys(NOMBRE_RETRO),
  conComentario: ['true', 'false'],
  desde: 'fecha',
  hasta: 'fecha',
} as const;

type Respuesta = Pagina<RetroFila> & { resumen: { positivas: number; negativas: number } };

/** Diseño `.etq`: el nombre de cada parte de la tarjeta. */
const ETQ = 'text-sm font-semibold text-tinta-media';

export default function PaginaRetroalimentacion() {
  return (
    <Suspense fallback={<p className="text-suave">Cargando calificaciones…</p>}>
      <Retroalimentacion />
    </Suspense>
  );
}

function Retroalimentacion() {
  const router = useRouter();
  const parametros = useSearchParams();
  const { filtros, intercambiadas } = conFechasEnOrden(leerFiltros(parametros, DEFINICION));
  const pagina = leerPagina(parametros);
  const retro = useConsulta<Respuesta>(
    `retroalimentacion${consulta({ ...filtros, pagina, porPagina: POR_PAGINA })}`,
  );
  const datos = retro.datos;

  return (
    <div className="flex flex-col gap-[18px]">
      <EncabezadoPagina
        titulo="Retroalimentación"
        descripcion="Las calificaciones «Útil» y «No útil» que dejaron los clientes, con su comentario y la respuesta del asesor que calificaron. Ver cada página queda registrado en la auditoría, porque los comentarios pueden traer datos personales."
      />

      <BarraFiltros
        nombre="calificaciones"
        valores={filtros}
        enVivo
        alFiltrar={(valores, { reemplazar }) => {
          // Si las fechas van al revés, la página las ordena al leerlas y lo dice.
          const destino = `/retroalimentacion${consulta({
            valor: valorDe(valores, 'valor'),
            conComentario: valorDe(valores, 'conComentario'),
            desde: valorDe(valores, 'desde'),
            hasta: valorDe(valores, 'hasta'),
          })}`;
          if (reemplazar) router.replace(destino, { scroll: false });
          else router.push(destino, { scroll: false });
        }}
      >
        <div className="min-w-[180px]">
          <Selector
            etiqueta="Calificación"
            name="valor"
            vacia="Todas"
            defaultValue={filtros.valor}
            opciones={Object.entries(NOMBRE_RETRO)}
          />
        </div>
        <div className="min-w-[200px]">
          <Selector
            etiqueta="Comentario"
            name="conComentario"
            vacia="Con o sin comentario"
            defaultValue={filtros.conComentario}
            opciones={[
              ['true', 'Con comentario'],
              ['false', 'Sin comentario'],
            ]}
          />
        </div>
        <Campo etiqueta="Desde" name="desde" type="date" defaultValue={filtros.desde} />
        <Campo etiqueta="Hasta" name="hasta" type="date" defaultValue={filtros.hasta} />
      </BarraFiltros>

      {retro.error ? (
        <ErrorCarga
          mensaje={retro.error}
          alReintentar={retro.recargar}
          desactualizado={datos !== null}
        />
      ) : null}

      <Resumen resumen={datos?.resumen ?? null} fallo={Boolean(retro.error) && !datos} />

      <p role="status" className={AYUDA}>
        {retro.cargando
          ? 'Cargando calificaciones…'
          : datos
            ? `${numero(datos.total)} ${datos.total === 1 ? 'calificación' : 'calificaciones'}.${
                intercambiadas ? AVISO_FECHAS : ''
              }`
            : ''}
      </p>

      {datos ? (
        <>
          {datos.filas.length === 0 ? (
            <p className="text-suave">No hay calificaciones con estos filtros.</p>
          ) : (
            <ul
              aria-label="Calificaciones"
              aria-busy={retro.cargando}
              className={`flex flex-col gap-3 ${retro.cargando ? 'opacity-90' : ''}`}
            >
              {datos.filas.map((fila) => (
                <Voto key={fila.id} fila={fila} />
              ))}
            </ul>
          )}
          <Paginacion
            nombre="calificaciones"
            pagina={pagina}
            porPagina={POR_PAGINA}
            total={datos.total}
            enPagina={datos.filas.length}
            hrefDe={(otra) => `/retroalimentacion${consulta({ ...filtros, pagina: otra })}`}
          />
        </>
      ) : null}
    </div>
  );
}

/** Diseño `.voto`: la calificación, cuándo y quién, el comentario y lo que se calificó. */
function Voto({ fila }: { fila: RetroFila }) {
  const util = fila.valor === 'UP';
  const delAsesor = fila.mensaje?.rol === 'ASISTENTE';
  return (
    <li>
      <article className="flex flex-col gap-2.5 rounded-xl border border-filete bg-white px-[18px] py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2
            className={`inline-flex items-center gap-1.5 text-base font-bold ${util ? 'text-ok' : 'text-error'}`}
          >
            <Pulgar arriba={util} />
            {NOMBRE_RETRO[fila.valor]}
            {/* Para navegar por encabezados: cada tarjeta se distingue. */}
            <span className="sr-only">, {fechaHora24(fila.createdAt)}</span>
          </h2>
          <span className={`cifra ${AYUDA}`}>
            {fechaHora24(fila.createdAt).replace(' ', ', ')} ·{' '}
            {fila.cliente ? fila.cliente.nombre : 'Sin identificar'}
          </span>
        </div>
        <div>
          <span className={ETQ}>Comentario</span>
          {fila.comentario === null ? (
            // Sin la caja de cita: no es algo que el cliente escribió.
            <p className="mt-1 text-suave">Sin comentario</p>
          ) : (
            <blockquote className="mt-1 rounded-r-lg border-l-[3px] border-[#c9bfa6] bg-sol px-3.5 py-2.5 wrap-anywhere whitespace-pre-line text-tinta">
              {fila.comentario}
            </blockquote>
          )}
        </div>
        <div>
          <span className={ETQ}>
            {fila.mensaje === null
              ? 'Qué calificó'
              : delAsesor
                ? 'Respuesta del asesor que calificó'
                : 'Mensaje que calificó'}
          </span>
          <p className="mt-1 wrap-anywhere whitespace-pre-line text-suave">
            {fila.mensaje === null
              ? 'Toda la conversación, no un mensaje.'
              : delAsesor && fila.mensaje.extracto !== null
                ? fila.mensaje.extracto
                : // El texto del cliente no sale en esta lista: se lee en la conversación, que
                  // queda en la auditoría.
                  'Un mensaje del cliente: léalo en la conversación.'}
          </p>
        </div>
        <div>
          <Link href={`/conversaciones/${fila.conversacionId}`} className={ENLACE_FILA}>
            Toda la conversación
            <span className="sr-only"> de la calificación del {fechaHora24(fila.createdAt)}</span>
          </Link>
        </div>
      </article>
    </li>
  );
}

function Pulgar({ arriba }: { arriba: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="size-[18px]"
    >
      {arriba ? (
        <>
          <path d="M7 10v11" />
          <path d="M15 5.9 14 10h5.8a2 2 0 0 1 2 2.3l-1.4 7A2 2 0 0 1 18.4 21H7V10l4-8a3 3 0 0 1 3 3.9z" />
        </>
      ) : (
        <>
          <path d="M17 14V3" />
          <path d="M9 18.1 10 14H4.2a2 2 0 0 1-2-2.3l1.4-7A2 2 0 0 1 5.6 3H17v11l-4 8a3 3 0 0 1-3-3.9z" />
        </>
      )}
    </svg>
  );
}

/**
 * «Resumen del periodo» (diseño): útiles y no útiles con los filtros de fecha y comentario (no el
 * de calificación), en texto y en una barra. Siempre ocupa su lugar, también mientras carga.
 */
function Resumen({
  resumen,
  fallo,
}: {
  resumen: { positivas: number; negativas: number } | null;
  /** La consulta falló sin datos anteriores: no se queda en «Cargando…». */
  fallo: boolean;
}) {
  const positivas = resumen?.positivas ?? 0;
  const negativas = resumen?.negativas ?? 0;
  const total = positivas + negativas;
  const pctUtil = total === 0 ? 0 : (positivas / total) * 100;
  return (
    <Seccion titulo="Resumen del periodo">
      <p className={AYUDA}>
        Tiene en cuenta las fechas y el comentario elegidos, pero no la calificación.
      </p>
      {resumen === null ? (
        <p className="text-suave">{fallo ? 'No se pudo cargar el resumen.' : 'Cargando…'}</p>
      ) : total === 0 ? (
        <p className="text-suave">Aún no hay calificaciones en este periodo.</p>
      ) : (
        <>
          <p className="text-[17px] text-tinta">
            <b className="cifra">
              {numero(positivas)} {positivas === 1 ? 'útil' : 'útiles'}
            </b>{' '}
            ({porcentaje(pctUtil)}) y{' '}
            <b className="cifra">
              {numero(negativas)} {negativas === 1 ? 'no útil' : 'no útiles'}
            </b>{' '}
            ({porcentaje(100 - pctUtil)}).
          </p>
          {/* La barra repite el texto de arriba: se oculta al lector de pantalla. */}
          <div
            aria-hidden="true"
            className="flex h-3.5 gap-0.5 overflow-hidden rounded-[7px] bg-white"
          >
            {positivas > 0 ? (
              <i className="block h-full bg-marino" style={{ width: `${pctUtil}%` }} />
            ) : null}
            {negativas > 0 ? <i className="block h-full flex-1 bg-[#c9bfa6]" /> : null}
          </div>
          <div aria-hidden="true" className="flex flex-wrap gap-[18px] text-sm text-suave">
            <span className="inline-flex items-center gap-1.5">
              <i className="inline-block size-3 rounded-[3px] bg-marino" />
              Útil
            </span>
            <span className="inline-flex items-center gap-1.5">
              <i className="inline-block size-3 rounded-[3px] bg-[#c9bfa6]" />
              No útil
            </span>
          </div>
        </>
      )}
    </Seccion>
  );
}
