'use client';

import {
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import {
  CONSEJOS_GENERALES,
  GUIAS,
  letraColumna,
  PARTES_GUIA,
  type ParteGuia,
} from '../lib/guia-importacion';
import { numero } from '../lib/catalogo';
import {
  type EstadoImportacion as Estado,
  ESTADOS_IMPORTACION,
  TIPO_XLSX,
  TIPOS_IMPORTACION,
  type TipoImportacion,
  conMegas,
  MEGAS_ARCHIVO,
} from '../lib/importaciones';
import { Encabezado, Etiqueta, FILA, TD, TH, Tabla } from './tabla';
import { AYUDA, ERROR, FOCO } from './ui';

/** Un enlace con forma de botón principal (p. ej. «Nueva importación»). */
export const ENLACE_BOTON = `inline-flex min-h-11 items-center justify-center rounded-boton bg-accion px-[18px] text-[15px] font-semibold text-white shadow-boton hover:bg-accion-osc ${FOCO}`;

/** Diseño: «Aplicada» en verde, «Por revisar» en ámbar, «Falló» en rojo y «Cancelada» en lila. */
const TONO_ESTADO = {
  PENDIENTE: 'neutro',
  VALIDANDO: 'neutro',
  VISTA_PREVIA: 'alerta',
  APLICANDO: 'neutro',
  COMPLETADA: 'bien',
  FALLIDA: 'error',
  CANCELADA: 'neutro',
} as const satisfies Record<Estado, 'neutro' | 'bien' | 'alerta' | 'error'>;

export function EstadoImportacion({ estado }: { estado: Estado }) {
  return <Etiqueta tono={TONO_ESTADO[estado]}>{ESTADOS_IMPORTACION[estado]}</Etiqueta>;
}

/** Los cuatro pasos del asistente (diseño `.pasos`). */
export const PASOS_IMPORTACION = ['Qué va a importar', 'Archivo', 'Vista previa', 'Resultado'];

/** Diseño `.pasos`: hechos en verde, el de ahora en índigo y los que faltan en arena. */
export function PasosImportacion({ actual }: { actual: 1 | 2 | 3 | 4 }) {
  return (
    <ol aria-label="Pasos de la importación" className="m-0 flex list-none flex-wrap gap-1.5 p-0">
      {PASOS_IMPORTACION.map((nombre, indice) => {
        const paso = indice + 1;
        const estado = paso < actual ? 'hecho' : paso === actual ? 'ahora' : 'falta';
        return (
          <li
            key={nombre}
            aria-current={estado === 'ahora' ? 'step' : undefined}
            className={`flex items-center gap-2 rounded-full py-2 pr-3.5 pl-2 text-sm font-semibold ${
              estado === 'hecho'
                ? 'bg-ok-fondo text-ok'
                : estado === 'ahora'
                  ? 'bg-indigo text-white'
                  : 'bg-arena text-suave'
            }`}
          >
            <b
              className={`grid size-[26px] place-items-center rounded-full text-[13px] ${
                estado === 'hecho'
                  ? 'bg-accion text-white'
                  : estado === 'ahora'
                    ? 'bg-white text-indigo'
                    : 'bg-white text-suave'
              }`}
            >
              {paso}
            </b>
            {nombre}
            {estado === 'ahora' ? null : (
              <span className="sr-only">{estado === 'hecho' ? ' (hecho)' : ' (pendiente)'}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** Diseño `.cifras` + `.dato`: cuadros con la cifra grande en Poppins. */
export function Cifras({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-3">{children}</dl>;
}

export function Cifra({
  valor,
  nombre,
  rojo = false,
}: {
  valor: number;
  nombre: string;
  /** El número en rojo (los errores, en el diseño). */
  rojo?: boolean;
}) {
  return (
    <div className="flex flex-col-reverse rounded-xl border border-filete bg-white px-3.5 py-3">
      <dt className={AYUDA}>{nombre}</dt>
      <dd
        className={`font-titulo text-[26px] leading-tight font-bold tabular-nums ${
          rojo ? 'text-error' : 'text-indigo'
        }`}
      >
        {numero(valor)}
      </dd>
    </div>
  );
}

/**
 * Diseño `.soltar`: el campo de archivo dentro de un recuadro punteado donde también se puede
 * soltar el archivo. Al soltarlo, queda en el mismo campo (el navegador muestra su nombre).
 */
export function ZonaArchivo({
  tipo,
  error,
  alElegir,
  megas = MEGAS_ARCHIVO,
}: {
  tipo: TipoImportacion;
  error: string | null;
  /** El tope de Configuración. */
  megas?: number | undefined;
  alElegir: (archivo: File | null) => void;
}) {
  const id = useId();
  const campo = useRef<HTMLInputElement>(null);
  const [encima, setEncima] = useState(false);
  const [elegido, setElegido] = useState<File | null>(null);

  // Un archivo soltado fuera del recuadro no debe abrirse en la pestaña y perder el asistente.
  useEffect(() => {
    const evitar = (evento: globalThis.DragEvent) => evento.preventDefault();
    window.addEventListener('dragover', evitar);
    window.addEventListener('drop', evitar);
    return () => {
      window.removeEventListener('dragover', evitar);
      window.removeEventListener('drop', evitar);
    };
  }, []);

  function elegir(archivo: File | null) {
    setElegido(archivo);
    alElegir(archivo);
  }

  function alSoltar(evento: DragEvent<HTMLDivElement>) {
    evento.preventDefault();
    setEncima(false);
    const archivos = evento.dataTransfer.files;
    if (archivos.length === 0) return;
    if (campo.current) campo.current.files = archivos;
    elegir(archivos[0] ?? null);
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div
        onDragOver={(evento) => {
          evento.preventDefault();
          setEncima(true);
        }}
        onDragLeave={(evento) => {
          // Pasar sobre el ícono o el texto de adentro no cuenta como salir.
          if (!evento.currentTarget.contains(evento.relatedTarget as Node | null)) setEncima(false);
        }}
        onDrop={alSoltar}
        className={`flex flex-col items-center gap-2.5 rounded-[14px] border-2 border-dashed p-7 text-center ${
          error
            ? 'border-error bg-error-fondo/40'
            : encima
              ? 'border-indigo bg-lila'
              : 'border-[#C9BFA6] bg-sol'
        }`}
      >
        <svg
          width="36"
          height="36"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#2D318C"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 16V4M7 9l5-5 5 5" />
          <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
        </svg>
        <label htmlFor={id} className="font-semibold text-tinta">
          Arrastre el archivo aquí o elíjalo
        </label>
        <input
          ref={campo}
          id={id}
          name="archivo"
          type="file"
          accept={`.xlsx,${TIPO_XLSX}`}
          aria-describedby={`${id}-ayuda${error ? ` ${id}-error` : ''}`}
          aria-invalid={error ? true : undefined}
          onChange={(evento: ChangeEvent<HTMLInputElement>) =>
            elegir(evento.target.files?.[0] ?? null)
          }
          className={`w-full max-w-[380px] text-sm text-tinta file:mr-3 file:min-h-11 file:cursor-pointer file:rounded-boton file:border-[1.5px] file:border-indigo file:bg-white file:px-3.5 file:font-semibold file:text-indigo hover:file:bg-lila ${FOCO}`}
        />
        <p role="status" className="text-sm font-semibold break-all text-tinta empty:sr-only">
          {elegido
            ? `Elegido: ${elegido.name} (${numero(Math.max(1, Math.round(elegido.size / 1024)))} KB)`
            : ''}
        </p>
        <span id={`${id}-ayuda`} className={AYUDA}>
          Formato .xlsx, hasta {megas} MB.
          <span className="sr-only">{` Archivo de ${TIPOS_IMPORTACION[tipo].toLowerCase()}.`}</span>
        </span>
      </div>
      {error ? (
        <p id={`${id}-error`} className={ERROR}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

const ICONO_GUIA = (
  <svg
    width="26"
    height="26"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" />
    <path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5" />
    <path d="M9 8h7M9 11.5h5" />
  </svg>
);

/**
 * Diseño «Cómo preparar el archivo»: cambia con lo que se va a importar y tiene cuatro partes en
 * pestañas (patrón de pestañas de la WAI: las flechas, Inicio y Fin mueven entre ellas).
 */
export function GuiaImportacion({
  tipo,
  nombreRecomendado,
  megas = MEGAS_ARCHIVO,
}: {
  tipo: TipoImportacion;
  nombreRecomendado: string;
  megas?: number | undefined;
}) {
  const id = useId();
  const [parte, setParte] = useState<ParteGuia>('pasos');
  const pestanas = useRef<(HTMLButtonElement | null)[]>([]);
  const guia = GUIAS[tipo];
  const nombreTipo = TIPOS_IMPORTACION[tipo];

  function alTecla(evento: KeyboardEvent<HTMLDivElement>) {
    // Alt+← es «Atrás» del navegador: con modificadores, la tecla no es de las pestañas.
    if (evento.altKey || evento.ctrlKey || evento.metaKey) return;
    const actual = PARTES_GUIA.findIndex(([clave]) => clave === parte);
    const ultimo = PARTES_GUIA.length - 1;
    const destino =
      evento.key === 'ArrowRight'
        ? actual === ultimo
          ? 0
          : actual + 1
        : evento.key === 'ArrowLeft'
          ? actual === 0
            ? ultimo
            : actual - 1
          : evento.key === 'Home'
            ? 0
            : evento.key === 'End'
              ? ultimo
              : null;
    if (destino === null) return;
    evento.preventDefault();
    setParte(PARTES_GUIA[destino]![0]);
    pestanas.current[destino]?.focus();
  }

  return (
    <section
      aria-labelledby={`${id}-titulo`}
      className="flex min-w-0 flex-col gap-4 rounded-tarjeta border border-filete bg-white p-4 sm:px-[22px] sm:py-5"
    >
      <div className="flex items-start gap-3.5">
        <span className="grid size-12 flex-none place-items-center rounded-[14px] bg-lila text-indigo">
          {ICONO_GUIA}
        </span>
        <div>
          <h2 id={`${id}-titulo`} className="text-[19px] leading-snug font-bold text-tinta">
            Cómo preparar el archivo · {nombreTipo}
          </h2>
          <p className={AYUDA}>
            La guía cambia con lo que elija importar. Siga los pasos y el archivo se aceptará a la
            primera.
          </p>
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Partes de la guía"
        onKeyDown={alTecla}
        className="flex gap-1 overflow-x-auto whitespace-nowrap shadow-[inset_0_-2px_0_var(--color-filete)]"
      >
        {PARTES_GUIA.map(([clave, nombre], indice) => {
          const elegida = clave === parte;
          return (
            <button
              key={clave}
              ref={(boton) => {
                pestanas.current[indice] = boton;
              }}
              id={`${id}-pestana-${clave}`}
              type="button"
              role="tab"
              aria-selected={elegida}
              aria-controls={`${id}-panel`}
              tabIndex={elegida ? 0 : -1}
              onClick={() => setParte(clave)}
              className={`inline-flex min-h-[46px] flex-none cursor-pointer items-center gap-2 border-b-[3px] px-4 font-semibold focus-visible:rounded-md focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-indigo ${
                elegida
                  ? 'border-indigo text-indigo'
                  : 'border-transparent text-suave hover:text-tinta'
              }`}
            >
              <b
                aria-hidden="true"
                className={`grid size-[22px] place-items-center rounded-full font-sans text-xs font-bold ${
                  elegida ? 'bg-indigo text-white' : 'bg-arena-media text-suave'
                }`}
              >
                {indice + 1}
              </b>
              {nombre}
            </button>
          );
        })}
      </div>

      <div
        id={`${id}-panel`}
        role="tabpanel"
        aria-labelledby={`${id}-pestana-${parte}`}
        tabIndex={0}
        className={`flex min-w-0 flex-col gap-4 rounded-md ${FOCO}`}
      >
        {parte === 'pasos' ? (
          <ol className="m-0 grid list-none grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-3 p-0">
            {guia.pasos.map(([titulo, detalle], indice) => (
              <li
                key={titulo}
                className="flex flex-col gap-1 rounded-xl border border-filete bg-sol px-3.5 pt-4 pb-3.5"
              >
                <span
                  aria-hidden="true"
                  className="mb-1.5 grid size-7 place-items-center rounded-full bg-indigo font-sans text-sm font-bold text-white"
                >
                  {indice + 1}
                </span>
                <b className="text-[15px]">{titulo}</b>
                <span className="text-sm leading-[1.45] text-suave">
                  {conMegas(detalle, megas)}
                </span>
              </li>
            ))}
          </ol>
        ) : null}

        {parte === 'archivo' ? (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-3">
            <Ficha titulo="Tipo de archivo">
              <ul className="m-0 flex list-disc flex-col gap-1 pl-[18px] text-sm leading-[1.45]">
                <li>
                  <span className="font-bold text-ok">Sí:</span> libro de Excel <b>.xlsx</b>, de
                  hasta <b>{megas} MB</b>.
                </li>
                <li>
                  <span className="font-bold text-error">No:</span> .xls (Excel antiguo), .csv,
                  .xlsm ni libros con macros.
                </li>
                <li>
                  <span className="font-bold text-error">No:</span> libros con contraseña o
                  cifrados.
                </li>
                <li>
                  Si lo tiene en otro formato: ábralo en Excel y use{' '}
                  <b>Archivo › Guardar como › Libro de Excel (.xlsx)</b>.
                </li>
              </ul>
            </Ficha>
            <Ficha titulo="Nombre del archivo">
              <p className={`m-0 ${AYUDA}`}>
                El sistema no exige un nombre, pero uno claro lo ayuda a encontrarlo en
                «Importaciones anteriores». Recomendado: qué es y la fecha, sin tildes ni espacios.
              </p>
              <span className="rounded-lg bg-lila px-2.5 py-2 font-mono text-[15px] font-semibold break-all text-indigo">
                {nombreRecomendado}
              </span>
              <span className={AYUDA}>
                La plantilla se descarga como <b>{guia.plantilla}</b>.
              </span>
            </Ficha>
            <Ficha titulo="Hojas y filas">
              <ul className="m-0 flex list-disc flex-col gap-1 pl-[18px] text-sm leading-[1.45]">
                <li>
                  Una hoja de datos (<b>{guia.hoja}</b>) con los títulos en la <b>fila 1</b> y los
                  datos desde la fila 2.
                </li>
                <li>La hoja INSTRUCCIONES de la plantilla se ignora: puede dejarla.</li>
                <li>
                  Hasta <b>3.000 filas</b> de datos con la plantilla y 5 hojas. Si tiene más,
                  divídalas en varios archivos.
                </li>
                <li>Las filas vacías se ignoran.</li>
              </ul>
            </Ficha>
          </div>
        ) : null}

        {parte === 'columnas' ? (
          <>
            <p className={`m-0 ${AYUDA}`}>
              Así se ve la hoja por dentro. Los títulos deben quedar escritos igual; el orden de las
              columnas puede cambiar.
            </p>
            <HojaEjemplo tipo={tipo} />
            <Tabla titulo={`Columnas de la hoja ${guia.hoja}`} anchoMinimo={760}>
              <Encabezado>
                <th scope="col" className={`${TH} w-[22%]`}>
                  Columna
                </th>
                <th scope="col" className={`${TH} w-[16%]`}>
                  ¿Obligatoria?
                </th>
                <th scope="col" className={`${TH} w-[44%]`}>
                  Qué escribir
                </th>
                <th scope="col" className={`${TH} w-[18%]`}>
                  Ejemplo
                </th>
              </Encabezado>
              <tbody>
                {guia.columnas.map((columna) => (
                  <tr key={columna.titulo} className={FILA}>
                    <th scope="row" className={`${TD} text-left align-top font-semibold`}>
                      {columna.titulo}
                    </th>
                    <td className={`${TD} align-top`}>{columna.obligatoria}</td>
                    <td className={`${TD} align-top`}>{columna.ayuda}</td>
                    <td className={`${TD} align-top tabular-nums`}>{columna.ejemplo}</td>
                  </tr>
                ))}
              </tbody>
            </Tabla>
          </>
        ) : null}

        {parte === 'consejos' ? (
          <ul className="m-0 grid list-none grid-cols-[repeat(auto-fit,minmax(min(280px,100%),1fr))] gap-2.5 p-0">
            {[...guia.consejos, ...CONSEJOS_GENERALES].map((consejo) => (
              <li
                key={consejo.texto}
                className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm leading-[1.45] ${
                  consejo.bien ? 'border-arena bg-sol' : 'border-error-borde bg-error-claro'
                }`}
              >
                {consejo.bien ? (
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="#00843F"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="mt-px flex-none"
                    aria-hidden="true"
                  >
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                ) : (
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="#B3261E"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    className="mt-px flex-none"
                    aria-hidden="true"
                  >
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                )}
                <span>
                  <span className="sr-only">{consejo.bien ? 'Sí: ' : 'No: '}</span>
                  {consejo.texto}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}

/** Diseño `.g-ficha`. */
function Ficha({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-filete bg-white p-4">
      <h3 className="m-0 font-titulo text-base font-bold text-indigo">{titulo}</h3>
      {children}
    </div>
  );
}

/** Diseño `.g-hoja`: la hoja de Excel dibujada, con letras, números de fila y pestañas. */
function HojaEjemplo({ tipo }: { tipo: TipoImportacion }) {
  const guia = GUIAS[tipo];
  const celda = 'border border-filete px-2.5 py-[7px] whitespace-nowrap';
  const gris = 'bg-arena-media text-center text-xs font-semibold text-suave';
  return (
    <div
      role="region"
      aria-label={`Ejemplo de la hoja ${guia.hoja}`}
      tabIndex={0}
      className={`overflow-auto rounded-[10px] border border-[#D9D0BC] bg-white ${FOCO}`}
    >
      <table className="min-w-full border-collapse text-[13px]">
        <thead>
          <tr>
            <th scope="col" className={`${celda} ${gris} w-[34px]`}>
              <span className="sr-only">Fila</span>
            </th>
            {guia.columnas.map((columna, indice) => (
              <th key={columna.titulo} scope="col" className={`${celda} ${gris}`}>
                {letraColumna(indice)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row" className={`${celda} ${gris}`}>
              1
            </th>
            {guia.columnas.map((columna) => (
              <td
                key={columna.titulo}
                className={`${celda} bg-indigo text-left font-bold text-white`}
              >
                {columna.titulo}
              </td>
            ))}
          </tr>
          {guia.filas.map((fila, indice) => (
            <tr key={indice}>
              <th scope="row" className={`${celda} ${gris}`}>
                {indice + 2}
              </th>
              {guia.columnas.map((columna, columnaIndice) => (
                <td
                  key={columna.titulo}
                  className={`${celda} text-left text-tinta ${fila.seccion ? 'bg-sol font-bold' : ''}`}
                >
                  {fila.celdas[columnaIndice] ?? ''}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div aria-hidden="true" className="flex border-t border-filete bg-arena-media text-xs">
        <span className="border-r border-filete bg-white px-3.5 py-1.5 font-bold text-indigo">
          {guia.hoja}
        </span>
        <span className="px-3.5 py-1.5 text-suave">INSTRUCCIONES</span>
      </div>
    </div>
  );
}
