'use client';

import Link from 'next/link';
import {
  createContext,
  type FormEvent,
  type ReactNode,
  useContext,
  useId,
  useRef,
  useState,
} from 'react';
import { Dialogo } from '../../../componentes/dialogo';
import { EncabezadoPagina } from '../../../componentes/pagina';
import { Pestanas } from '../../../componentes/pestanas';
import { Etiqueta } from '../../../componentes/tabla';
import {
  AreaTexto,
  Aviso,
  AYUDA,
  Boton,
  Campo,
  ERROR,
  FOCO,
  RegionMensaje,
} from '../../../componentes/ui';
import {
  aBorrador,
  type AjustesComercial,
  type Borrador,
  cuerpoGrupo,
  type Definiciones,
  type DefinicionCorreo,
  erroresGrupo,
  hayCambios,
  type IdCorreo,
  insertar,
  type Interruptor,
  type NombreGrupo,
  problemasEditor,
  type TextoCorreo,
  textoOriginalDe,
  type TodoAjustes,
  vistaPrevia,
} from '../../../lib/ajustes';
import { IVA_PORCENTAJE } from '../../../lib/catalogo';
import { useConsulta, useEnvio } from '../../../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../../../lib/errores';
import { useValores } from '../../../lib/formulario';
import { useSesion } from '../../../lib/sesion';

type Resultado = { texto: string; tono: 'error' | 'info' | 'exito' };
type Avisar = (resultado: Resultado | null) => void;

const PESTANAS = [
  ['correos', 'Correos'],
  ['empresa', 'Empresa y contacto'],
  ['cotizaciones', 'Cotizaciones'],
  ['clientes', 'Clientes y acceso'],
  ['seguridad', 'Seguridad del panel'],
  ['ia', 'Inteligencia artificial'],
  ['importaciones', 'Importaciones'],
] as const;
type Pestana = (typeof PESTANAS)[number][0];

/** Diseño `.sec-c`. */
const SECCION =
  'flex min-w-0 flex-col gap-3.5 rounded-tarjeta border border-filete bg-white p-4 sm:px-[22px] sm:py-5';
const TITULO = 'text-[19px] leading-snug font-bold text-tinta';
/** Diseño `.grupo`: el subtítulo en mayúsculas de un grupo de ajustes. */
const SUBTITULO = 'mt-1.5 text-[13px] font-bold tracking-[.04em] text-suave uppercase';
const RUTA_COMERCIAL = 'configuracion/comercial';

/** Ajustes del asesor y del panel, por tema (docs/11 etapa 7, ADR-042). */
export default function PaginaConfiguracion() {
  const consulta = useConsulta<TodoAjustes>('configuracion');
  const comercial = useConsulta<AjustesComercial>(RUTA_COMERCIAL);
  const [pestana, setPestana] = useState<Pestana>('correos');
  const [mensaje, setMensaje] = useState<Resultado | null>(null);
  const datos = consulta.datos;

  function recargar() {
    consulta.recargar();
    comercial.recargar();
  }

  return (
    <div className="flex flex-col gap-[18px]">
      <EncabezadoPagina
        titulo="Configuración"
        descripcion="Ajustes del asesor y del panel, por tema. Guardar un cambio pide confirmar su identidad, y el cambio queda en la auditoría con el valor de antes y el de después."
      />
      <Pestanas
        etiqueta="Temas de la configuración"
        pestanas={PESTANAS}
        actual={pestana}
        alCambiar={(p) => {
          setPestana(p);
          setMensaje(null);
        }}
      >
        <div className="flex flex-col gap-4">
          <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
          <RegionMensaje mensaje={consulta.error ?? comercial.error} />
          <p role="status" className="text-suave empty:hidden">
            {!datos && !consulta.error ? 'Cargando la configuración…' : ''}
          </p>
          {!datos ? null : (
            // Todas quedan montadas: cambiar de pestaña no borra lo que se estaba escribiendo.
            <>
              <div hidden={pestana !== 'correos'}>
                <Correos datos={datos} avisar={setMensaje} alGuardar={recargar} />
              </div>
              <div hidden={pestana !== 'empresa'}>
                {comercial.datos ? (
                  <Empresa
                    datos={datos}
                    comercial={comercial.datos}
                    avisar={setMensaje}
                    alGuardar={recargar}
                  />
                ) : comercial.error ? null : (
                  <p className="text-suave">Cargando…</p>
                )}
              </div>
              <div hidden={pestana !== 'cotizaciones'}>
                <Cotizaciones datos={datos} avisar={setMensaje} alGuardar={recargar} />
              </div>
              <div hidden={pestana !== 'clientes'}>
                <Clientes datos={datos} avisar={setMensaje} alGuardar={recargar} />
              </div>
              <div hidden={pestana !== 'seguridad'}>
                <Seguridad datos={datos} avisar={setMensaje} alGuardar={recargar} />
              </div>
              <div hidden={pestana !== 'ia'}>
                <InteligenciaArtificial datos={datos} avisar={setMensaje} alGuardar={recargar} />
              </div>
              <div hidden={pestana !== 'importaciones'}>
                <Importaciones datos={datos} avisar={setMensaje} alGuardar={recargar} />
              </div>
            </>
          )}
        </div>
      </Pestanas>
    </div>
  );
}

interface PropsTema {
  datos: TodoAjustes;
  avisar: Avisar;
  alGuardar: () => void;
}

// ─── Formularios de un grupo ────────────────────────────────────────────────────────────────

interface ContextoFormulario {
  defs: Definiciones;
  borrador: Borrador;
  cambiar: (campo: string, valor: string | boolean) => void;
  errores: Record<string, string>;
}

const Formulario = createContext<ContextoFormulario | null>(null);

function useFormulario(): ContextoFormulario {
  const contexto = useContext(Formulario);
  if (!contexto) throw new Error('Un campo de Configuración va dentro de su formulario.');
  return contexto;
}

/**
 * Un grupo de ajustes en un formulario: valida con los topes que manda la API, no envía si no hay
 * cambios y guarda el grupo entero (la API pide confirmar la identidad). `extra` es otro guardado
 * del mismo botón (el correo de la copia oculta, que tiene su propia ruta).
 */
function FormularioGrupo({
  grupo,
  nombre,
  datos,
  alGuardar,
  titulo,
  ayuda,
  extra,
  children,
}: PropsTema & {
  grupo: NombreGrupo;
  /** El nombre de la pestaña, para el mensaje («Cambios guardados en …»). */
  nombre: string;
  titulo: string;
  ayuda?: string;
  extra?: {
    cambia: boolean;
    guardar: () => Promise<void>;
    /** Errores del campo de más, por su nombre en la API. */
    alError: (errores: Record<string, string>) => boolean;
  };
  children: ReactNode;
}) {
  const { pedir } = useSesion();
  // El mensaje va junto al botón: en el celular, arriba quedaría fuera de la pantalla.
  const [mensaje, setMensaje] = useState<Resultado | null>(null);
  const defs = datos.definiciones.grupos[grupo];
  const guardado = aBorrador(datos.grupos[grupo]);
  const { valores, cambiar, marcarGuardado } = useValores<Borrador>(
    guardado,
    JSON.stringify(guardado),
  );
  const [errores, setErrores] = useState<Record<string, string>>({});
  const { ocupado, ejecutar } = useEnvio();
  const formulario = useRef<HTMLFormElement>(null);

  function enfocarError() {
    // Tras pintar los errores: así el lector de pantalla lee el campo con su mensaje.
    requestAnimationFrame(() =>
      formulario.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
    );
  }

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    void ejecutar(async () => {
      setMensaje(null);
      const encontrados = erroresGrupo(defs, valores);
      setErrores(encontrados);
      if (Object.keys(encontrados).length > 0) {
        setMensaje({ texto: 'Revise los campos marcados.', tono: 'error' });
        enfocarError();
        return;
      }
      const cambiaGrupo = hayCambios(defs, guardado, valores);
      if (!cambiaGrupo && !extra?.cambia) {
        setMensaje({ texto: 'No hay cambios que guardar.', tono: 'info' });
        return;
      }
      try {
        if (cambiaGrupo) {
          await pedir(`configuracion/grupos/${grupo}`, {
            metodo: 'PUT',
            cuerpo: cuerpoGrupo(defs, valores),
            accion: `guardar los cambios de «${nombre}»`,
          });
        }
        if (extra?.cambia) await extra.guardar();
        marcarGuardado();
        setMensaje({
          texto: `Cambios guardados en «${nombre}». Quedan en la auditoría.`,
          tono: 'exito',
        });
        alGuardar();
      } catch (falla) {
        const porCampo = erroresPorCampo(falla);
        const delExtra = extra?.alError(porCampo) ?? false;
        if (Object.keys(porCampo).length > 0) {
          setErrores(porCampo);
          setMensaje({ texto: 'Revise los campos marcados.', tono: 'error' });
          enfocarError();
        } else if (!delExtra) {
          setMensaje(resultadoDeError(falla));
        }
        if (cambiaGrupo && extra?.cambia) alGuardar();
      }
    });
  }

  return (
    <Formulario.Provider
      value={{
        defs,
        borrador: valores,
        cambiar: (campo, valor) => cambiar(campo, valor),
        errores,
      }}
    >
      <form ref={formulario} onSubmit={enviar} noValidate className={SECCION}>
        <div>
          <h2 className={TITULO}>{titulo}</h2>
          {ayuda ? <p className={AYUDA}>{ayuda}</p> : null}
        </div>
        {children}
        <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1.5">
          <div className="min-w-0 flex-[1_1_260px]">
            <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
          </div>
          <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
            Guardar los cambios
          </Boton>
        </div>
      </form>
    </Formulario.Provider>
  );
}

/** Un texto del grupo, con su largo máximo. */
function CampoGrupo({
  campo,
  etiqueta,
  ayuda,
  tipo = 'text',
  placeholder,
  enRejilla = false,
}: {
  campo: string;
  enRejilla?: boolean;
  etiqueta: string;
  ayuda?: string;
  tipo?: 'text' | 'email' | 'tel';
  placeholder?: string;
}) {
  const { defs, borrador, cambiar, errores } = useFormulario();
  const def = defs[campo];
  return (
    <Campo
      etiqueta={etiqueta}
      name={campo}
      type={tipo}
      inputMode={tipo === 'email' ? 'email' : tipo === 'tel' ? 'tel' : undefined}
      autoComplete="off"
      spellCheck={tipo === 'text'}
      maxLength={def?.tipo === 'texto' ? def.max : undefined}
      placeholder={placeholder}
      value={String(borrador[campo] ?? '')}
      onChange={(e) => cambiar(campo, e.target.value)}
      ayuda={ayuda}
      error={errores[campo] ?? null}
      enRejilla={enRejilla}
    />
  );
}

/** Diseño `.aj`: el nombre y la ayuda a la izquierda; el control a la derecha. */
function Fila({
  id,
  etiqueta,
  ayuda,
  error,
  control,
}: {
  /** El id del control: la etiqueta lo nombra. Sin id, la etiqueta es solo texto. */
  id?: string;
  etiqueta: string;
  ayuda?: ReactNode;
  error?: string | null;
  control: ReactNode;
}) {
  return (
    <div className="grid grid-cols-1 items-center gap-x-6 gap-y-2 border-t border-filete-claro py-4 first:border-t-0 first:pt-1 min-[900px]:grid-cols-[minmax(0,1fr)_minmax(220px,300px)]">
      <div className="flex flex-col gap-[3px]">
        {id ? (
          <label htmlFor={id} className="text-[15px] font-semibold text-tinta">
            {etiqueta}
          </label>
        ) : (
          <b className="text-[15px] font-semibold text-tinta">{etiqueta}</b>
        )}
        {ayuda ? (
          <p id={id ? `${id}-ayuda` : undefined} className={AYUDA}>
            {ayuda}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2.5">{control}</div>
      {error ? (
        <p id={`${id}-error`} className={`${ERROR} min-[900px]:col-span-2`}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Un número del grupo: su rango va en la ayuda, para que se vea hasta dónde se puede ir. */
function FilaNumero({
  campo,
  etiqueta,
  ayuda,
  unidad,
}: {
  campo: string;
  etiqueta: string;
  ayuda?: string;
  unidad: string;
}) {
  const { defs, borrador, cambiar, errores } = useFormulario();
  const id = useId();
  const def = defs[campo];
  if (def?.tipo !== 'numero') return null;
  const error = errores[campo] ?? null;
  const rango = `De ${def.min} a ${def.max} ${unidad}.`;
  return (
    <Fila
      id={id}
      etiqueta={etiqueta}
      ayuda={ayuda ? `${ayuda} ${rango}` : rango}
      error={error}
      control={
        <>
          <input
            id={id}
            name={campo}
            type="number"
            inputMode="numeric"
            min={def.min}
            max={def.max}
            step={1}
            value={String(borrador[campo] ?? '')}
            onChange={(e) => cambiar(campo, e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={`${id}-ayuda${error ? ` ${id}-error` : ''}`}
            className={`min-h-11 w-[110px] rounded-campo border-[1.5px] bg-white px-3 py-2 text-base font-semibold text-tinta tabular-nums ${error ? 'border-error' : 'border-borde-campo'} ${FOCO}`}
          />
          <span className="text-sm text-suave">{unidad}</span>
        </>
      }
    />
  );
}

/**
 * Un interruptor de la IA (diseño `.interr`). Si el `.env` del servidor lo frena, se ve apagado y
 * no se puede encender (decisión del usuario: el `.env` es el freno).
 */
function FilaInterruptor({
  campo,
  etiqueta,
  ayuda,
  frenado,
}: {
  campo: Interruptor;
  etiqueta: string;
  ayuda: string;
  frenado: boolean;
}) {
  const { borrador, cambiar } = useFormulario();
  const id = useId();
  const encendido = borrador[campo] === true;
  return (
    <Fila
      id={id}
      etiqueta={etiqueta}
      ayuda={
        frenado ? `${ayuda} El servidor la tiene apagada: no se puede encender desde aquí.` : ayuda
      }
      control={
        <>
          <input
            id={id}
            name={campo}
            type="checkbox"
            role="switch"
            checked={encendido}
            // Frenado sigue en el orden de Tab para que se oiga por qué no cambia.
            aria-disabled={frenado || undefined}
            onChange={(e) => {
              if (!frenado) cambiar(campo, e.target.checked);
            }}
            aria-describedby={`${id}-ayuda`}
            // El apagado lleva el borde de los campos (3,8:1 sobre blanco, WCAG 1.4.11).
            className={`relative h-[30px] w-[52px] flex-none cursor-pointer appearance-none rounded-full bg-borde-campo transition-colors after:absolute after:top-[3px] after:left-[3px] after:size-6 after:rounded-full after:bg-white after:shadow-[0_1px_3px_rgba(27,31,59,.3)] after:transition-transform checked:bg-accion checked:after:translate-x-[22px] aria-disabled:cursor-not-allowed aria-disabled:opacity-60 before:absolute before:-inset-y-[7px] before:inset-x-0 before:content-[''] motion-reduce:transition-none motion-reduce:after:transition-none ${FOCO}`}
          />
          <span className="text-sm text-suave">
            {frenado ? 'Apagado por el servidor' : encendido ? 'Encendido' : 'Apagado'}
          </span>
        </>
      }
    />
  );
}

// ─── Correos ────────────────────────────────────────────────────────────────────────────────

function Icono({ children, tamano = 20 }: { children: ReactNode; tamano?: number }) {
  return (
    <svg
      width={tamano}
      height={tamano}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="flex-none"
    >
      {children}
    </svg>
  );
}

function Correos({ datos, avisar, alGuardar }: PropsTema) {
  const { pedir } = useSesion();
  const [editando, setEditando] = useState<IdCorreo | null>(null);
  const [restaurando, setRestaurando] = useState<IdCorreo | null>(null);
  const { ocupado, ejecutar } = useEnvio();
  const ids = Object.keys(datos.definiciones.correos) as IdCorreo[];
  // «Restaurar el original» desaparece al restaurar: el foco va a «Editar el correo» de la tarjeta.
  const botonesEditar = useRef<Partial<Record<IdCorreo, HTMLButtonElement | null>>>({});
  const enfocarEditar = (id: IdCorreo) =>
    requestAnimationFrame(() => botonesEditar.current[id]?.focus());

  function restaurar(id: IdCorreo) {
    void ejecutar(async () => {
      try {
        await pedir(`configuracion/correos/${id}`, {
          metodo: 'DELETE',
          accion: 'volver al texto original del correo',
        });
        setRestaurando(null);
        enfocarEditar(id);
        avisar({ texto: 'El correo volvió a su texto original.', tono: 'exito' });
        alGuardar();
      } catch (falla) {
        setRestaurando(null);
        avisar(resultadoDeError(falla));
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="flex items-start gap-3 rounded-xl bg-lila px-4 py-3 text-sm text-tinta">
        <span className="mt-px text-indigo">
          <Icono>
            <rect x="3" y="5" width="18" height="14" rx="2" />
            <path d="M3.5 6.5l8.5 6.5 8.5-6.5" />
          </Icono>
        </span>
        <span>
          Estos son los correos que envía el asesor. Puede cambiar el asunto y el texto; las
          palabras entre llaves, como {'{enlace}'}, se llenan solas al enviar. Los correos salen de
          la dirección que fija el servidor; esa no se cambia aquí.
        </span>
      </p>
      <h2 className="sr-only">Correos que envía el asesor</h2>
      <ul
        role="list"
        className="grid grid-cols-[repeat(auto-fit,minmax(min(300px,100%),1fr))] gap-4"
      >
        {ids.map((id) => {
          const def = datos.definiciones.correos[id];
          const { texto, editado } = datos.correos[id];
          return (
            <li
              key={id}
              className="flex flex-col gap-2.5 rounded-tarjeta border border-filete bg-white px-5 py-[18px]"
            >
              <div className="flex items-start justify-between gap-2.5">
                <h3 className="font-titulo text-[17px] leading-[1.3] font-bold text-tinta">
                  {def.nombre}
                </h3>
                <Etiqueta tono={editado ? 'alerta' : 'neutro'}>
                  {editado ? 'Editado' : 'Texto original'}
                </Etiqueta>
              </div>
              <div className="flex flex-col gap-[3px] text-[13.5px] text-suave">
                <span>
                  <b className="font-semibold text-tinta">A quién:</b> {def.para}
                </span>
                <span>
                  <b className="font-semibold text-tinta">Cuándo:</b> {def.cuando}
                </span>
              </div>
              <div className="flex flex-col gap-1.5 rounded-[10px] border border-arena bg-sol px-3.5 py-3 text-[13.5px]">
                <span className="font-bold text-tinta">{texto.asuntos[0]}</span>
                <span className="line-clamp-3 whitespace-pre-line text-suave">{texto.cuerpo}</span>
              </div>
              <div className="mt-auto flex flex-wrap gap-2">
                <Boton
                  ref={(boton) => {
                    botonesEditar.current[id] = boton;
                  }}
                  onClick={() => {
                    avisar(null);
                    setEditando(id);
                  }}
                  aria-label={`Editar el correo «${def.nombre}»`}
                >
                  Editar el correo
                </Boton>
                {editado ? (
                  <Boton
                    variante="suave"
                    onClick={() => {
                      avisar(null);
                      setRestaurando(id);
                    }}
                    aria-label={`Restaurar el original de «${def.nombre}»`}
                  >
                    Restaurar el original
                  </Boton>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>

      {editando ? (
        <EditorCorreo
          key={editando}
          id={editando}
          def={datos.definiciones.correos[editando]}
          texto={datos.correos[editando].texto}
          alCerrar={() => setEditando(null)}
          alGuardado={(texto) => {
            setEditando(null);
            avisar({ texto, tono: 'exito' });
            alGuardar();
          }}
        />
      ) : null}

      <Dialogo
        abierto={restaurando !== null}
        alCerrar={() => setRestaurando(null)}
        titulo="¿Volver al texto original?"
        descripcion={
          restaurando
            ? `El correo «${datos.definiciones.correos[restaurando].nombre}» vuelve al asunto y al texto con que vino el asesor. Se le pedirá confirmar su identidad.`
            : null
        }
        icono="restaurar"
        tamano="chico"
        ocupado={ocupado}
        pie={
          <>
            <Boton variante="secundario" onClick={() => setRestaurando(null)}>
              Cancelar
            </Boton>
            <Boton
              ocupado={ocupado}
              textoOcupado="Restaurando…"
              onClick={() => restaurando && restaurar(restaurando)}
            >
              Sí, volver al original
            </Boton>
          </>
        }
      />
    </div>
  );
}

function mismoTexto(a: TextoCorreo, b: TextoCorreo): boolean {
  return a.cuerpo === b.cuerpo && a.asuntos.every((asunto, i) => asunto === b.asuntos[i]);
}

/**
 * El editor de un correo: los asuntos, el texto, las palabras que se llenan solas (se ponen donde
 * está el cursor) y la vista previa con datos de ejemplo. Guardar el texto original es restaurar.
 */
function EditorCorreo({
  id,
  def,
  texto,
  alCerrar,
  alGuardado,
}: {
  id: IdCorreo;
  def: DefinicionCorreo;
  texto: TextoCorreo;
  alCerrar: () => void;
  alGuardado: (mensaje: string) => void;
}) {
  const { pedir } = useSesion();
  const [borrador, setBorrador] = useState<TextoCorreo>(texto);
  // Un error que no es de un campo (la API, la red o la identidad sin confirmar).
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [intentado, setIntentado] = useState(false);
  const [descartando, setDescartando] = useState(false);
  const { ocupado, ejecutar } = useEnvio();
  const cuerpo = useRef<HTMLTextAreaElement>(null);
  const idProblemas = useId();
  const problemas = problemasEditor(def, borrador);
  // El asunto vacío se marca en su campo; lo demás (palabras) va en el aviso bajo el texto.
  const vacios = borrador.asuntos.map((a) => a.trim() === '');
  const delTexto = problemas.filter((p) => p !== 'Escriba el asunto.');

  /** Cerrar con cambios sin guardar pregunta antes (Escape, la «X», el fondo o «Cancelar»). */
  function pedirCerrar() {
    if (mismoTexto(borrador, texto)) alCerrar();
    else setDescartando(true);
  }
  const previa = vistaPrevia(def, borrador);
  const original = textoOriginalDe(def);

  function ponerPalabra(clave: string) {
    const campo = cuerpo.current;
    const marca = `{${clave}}`;
    const inicio = campo?.selectionStart ?? borrador.cuerpo.length;
    const fin = campo?.selectionEnd ?? inicio;
    const nuevo = insertar(borrador.cuerpo, inicio, fin, marca);
    setBorrador((b) => ({ ...b, cuerpo: nuevo.texto }));
    // Tras pintar el texto nuevo: el cursor queda después de la palabra.
    requestAnimationFrame(() => {
      campo?.focus();
      campo?.setSelectionRange(nuevo.cursor, nuevo.cursor);
    });
  }

  function guardar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    void ejecutar(async () => {
      setResultado(null);
      if (problemas.length > 0) {
        setIntentado(true);
        // Tras pintar los errores, al primer campo marcado: un asunto vacío o el texto.
        requestAnimationFrame(() =>
          document.querySelector<HTMLElement>('dialog[open] [aria-invalid="true"]')?.focus(),
        );
        return;
      }
      try {
        if (mismoTexto(borrador, original)) {
          await pedir(`configuracion/correos/${id}`, {
            metodo: 'DELETE',
            accion: 'volver al texto original del correo',
          });
          alGuardado('El correo volvió a su texto original.');
        } else {
          await pedir(`configuracion/correos/${id}`, {
            metodo: 'PUT',
            cuerpo: {
              asuntos: borrador.asuntos.map((a) => a.trim()),
              cuerpo: borrador.cuerpo.trim(),
            },
            accion: 'guardar el correo',
          });
          alGuardado('Correo guardado. Los próximos envíos usan el texto nuevo.');
        }
      } catch (falla) {
        setResultado(resultadoDeError(falla));
      }
    });
  }

  return (
    <>
      <Dialogo
        abierto
        alCerrar={pedirCerrar}
        titulo={def.nombre}
        descripcion={`A quién: ${def.para}`}
        icono="correo"
        tamano="editor"
        alEnviar={guardar}
        ocupado={ocupado}
        pie={
          <>
            <span className="mr-auto">
              <Boton variante="suave" onClick={() => setBorrador(original)}>
                Restaurar el texto original
              </Boton>
            </span>
            <Boton variante="secundario" onClick={pedirCerrar}>
              Cancelar
            </Boton>
            <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
              Guardar el correo
            </Boton>
          </>
        }
      >
        <RegionMensaje mensaje={resultado?.texto ?? null} tono={resultado?.tono ?? 'error'} />
        <div className="grid gap-[22px] min-[900px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-3.5">
            {def.asuntos.map(([etiqueta], i) => (
              <Campo
                key={etiqueta}
                etiqueta={etiqueta}
                maxLength={160}
                error={intentado && vacios[i] ? 'Escriba el asunto.' : null}
                value={borrador.asuntos[i] ?? ''}
                onChange={(e) => {
                  const valor = e.target.value;
                  setBorrador((b) => ({
                    ...b,
                    asuntos: b.asuntos.map((a, j) => (j === i ? valor : a)),
                  }));
                }}
              />
            ))}
            <AreaTexto
              ref={cuerpo}
              etiqueta="Texto del correo"
              codigo
              rows={11}
              maxLength={4000}
              value={borrador.cuerpo}
              onChange={(e) => {
                const valor = e.target.value;
                setBorrador((b) => ({ ...b, cuerpo: valor }));
              }}
              aria-invalid={delTexto.length > 0 ? true : undefined}
              aria-describedby={delTexto.length > 0 ? idProblemas : undefined}
            />
            {delTexto.length > 0 ? (
              <div id={idProblemas}>
                <Aviso tono="error">{delTexto.join(' ')}</Aviso>
              </div>
            ) : null}
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-bold text-tinta">Palabras que se llenan solas</h3>
              <p className={AYUDA}>Elija una para ponerla donde está el cursor en el texto.</p>
              <div className="flex flex-wrap gap-2">
                {def.variables.map(([clave, descripcion]) => (
                  <button
                    key={clave}
                    type="button"
                    onClick={() => ponerPalabra(clave)}
                    aria-label={`Poner {${clave}}: ${descripcion}`}
                    className={`inline-flex min-h-11 flex-col gap-px rounded-[10px] border-[1.5px] border-borde-campo bg-white px-3 py-1.5 text-left hover:border-indigo hover:bg-lila ${FOCO}`}
                  >
                    <code className="font-mono text-[13.5px] font-semibold text-indigo">
                      {`{${clave}}`}
                    </code>
                    <small className="text-xs text-suave">{descripcion}</small>
                  </button>
                ))}
              </div>
            </div>
          </div>
          <section
            aria-labelledby={`${idProblemas}-previa`}
            className="self-start overflow-hidden rounded-xl border border-filete bg-white min-[900px]:sticky min-[900px]:top-28"
          >
            <div className="flex flex-col gap-[3px] border-b border-filete bg-arena-media px-4 py-3 text-[13px] text-suave">
              <span id={`${idProblemas}-previa`}>Vista previa con datos de ejemplo</span>
              <b className="text-[15px] text-tinta">{previa.asunto}</b>
            </div>
            <pre className="m-0 p-4 font-sans text-[15px] leading-[1.55] whitespace-pre-wrap text-tinta">
              {previa.cuerpo}
            </pre>
            {def.adjunto ? (
              <p className="mx-4 mb-4 rounded-lg border border-dashed border-[#c9bfa6] px-3 py-2.5 text-[13px] text-suave">
                Adjunto: {def.adjunto}
              </p>
            ) : null}
          </section>
        </div>
      </Dialogo>
      <Dialogo
        abierto={descartando}
        alCerrar={() => setDescartando(false)}
        titulo="¿Descartar los cambios?"
        descripcion="Lo que cambió en este correo no se ha guardado."
        icono="alerta"
        tamano="chico"
        pie={
          <>
            <Boton variante="secundario" onClick={() => setDescartando(false)}>
              Seguir editando
            </Boton>
            <Boton
              onClick={() => {
                setDescartando(false);
                alCerrar();
              }}
            >
              Descartar
            </Boton>
          </>
        }
      />
    </>
  );
}

// ─── Empresa y contacto ─────────────────────────────────────────────────────────────────────

function Empresa({
  datos,
  comercial,
  avisar,
  alGuardar,
}: PropsTema & { comercial: AjustesComercial }) {
  const { pedir } = useSesion();
  const guardada = comercial.correoCopiaCotizaciones ?? '';
  const { valores, cambiar, marcarGuardado } = useValores(
    { copia: guardada },
    comercial.updatedAt ?? 'nuevo',
  );
  const [errorCopia, setErrorCopia] = useState<string | null>(null);
  const copia = valores.copia.trim();

  return (
    <FormularioGrupo
      grupo="empresa"
      nombre="Empresa y contacto"
      titulo="Empresa y contacto"
      ayuda="Salen en la cotización en PDF, en los correos, en lo que dice el asesor y en «Hablar con un asesor» del chat."
      datos={datos}
      avisar={avisar}
      alGuardar={alGuardar}
      extra={{
        cambia: copia !== guardada,
        guardar: async () => {
          setErrorCopia(null);
          await pedir(RUTA_COMERCIAL, {
            metodo: 'PUT',
            cuerpo: { correoCopiaCotizaciones: copia === '' ? null : copia },
            accion: 'cambiar el correo de la copia de las cotizaciones',
          });
          marcarGuardado();
        },
        alError: (errores) => {
          const error = errores['correoCopiaCotizaciones'];
          if (!error) return false;
          setErrorCopia(error);
          return true;
        },
      }}
    >
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(280px,100%),1fr))] gap-x-5 gap-y-3.5">
        <CampoGrupo enRejilla campo="razonSocial" etiqueta="Razón social" />
        <CampoGrupo enRejilla campo="sitioWeb" etiqueta="Sitio web" />
        <CampoGrupo enRejilla campo="direccionBodega" etiqueta="Dirección de la bodega" />
        <CampoGrupo enRejilla campo="correoComercial" etiqueta="Correo de comercial" tipo="email" />
        <CampoGrupo
          enRejilla
          campo="telefonoComercial"
          etiqueta="Teléfono de comercial"
          tipo="tel"
        />
        <CampoGrupo
          enRejilla
          campo="otroTelefonoComercial"
          etiqueta="Otro teléfono de comercial (opcional)"
          tipo="tel"
        />
        <CampoGrupo
          enRejilla
          campo="correoRespuestas"
          etiqueta="Correo que recibe las respuestas a las cotizaciones (opcional)"
          tipo="email"
          placeholder="Si lo deja vacío, llegan a comercial"
          ayuda="Cuando un cliente responde el correo de su cotización, la respuesta llega aquí."
        />
        <Campo
          enRejilla
          etiqueta="Correo con copia oculta de cada cotización (opcional)"
          name="correoCopiaCotizaciones"
          type="email"
          inputMode="email"
          autoComplete="off"
          spellCheck={false}
          maxLength={254}
          value={valores.copia}
          onChange={(e) => cambiar('copia', e.target.value)}
          ayuda="Recibe una copia oculta de cada cotización que el asesor envía, con el PDF. Si lo deja vacío, la cotización le llega solo al cliente."
          error={errorCopia}
        />
      </div>
    </FormularioGrupo>
  );
}

// ─── Cotizaciones ───────────────────────────────────────────────────────────────────────────

/** Diseño `.fijo`: lo que no se cambia aquí, con un candado o un documento. */
function Fijo({ icono, titulo, children }: { icono: ReactNode; titulo: string; children: string }) {
  return (
    <div className="flex flex-[1_1_320px] items-start gap-3.5 rounded-xl bg-arena-media px-4 py-3.5">
      <span className="grid size-10 flex-none place-items-center rounded-full bg-white text-suave">
        {icono}
      </span>
      <div className="flex flex-col gap-[3px]">
        <b className="font-semibold text-tinta">{titulo}</b>
        <p className={AYUDA}>{children}</p>
      </div>
    </div>
  );
}

function Cotizaciones(props: PropsTema) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-4">
        <Fijo
          titulo={`IVA: ${IVA_PORCENTAJE} %`}
          icono={
            <Icono>
              <rect x="5" y="11" width="14" height="10" rx="2" />
              <path d="M8 11V7a4 4 0 018 0v4" />
            </Icono>
          }
        >
          Se suma a todos los precios. No se cambia aquí: un error movería todos los totales. Si
          cambia la ley, se ajusta en el sistema.
        </Fijo>
        <Fijo
          titulo="Condiciones, garantía y advertencias"
          icono={
            <Icono>
              <path d="M6 3h9l4 4v14H6z" />
              <path d="M14 3v5h5M9 13h7M9 17h7" />
            </Icono>
          }
        >
          El asesor y el PDF las citan al pie de la letra del documento de políticas. No se editan
          aquí, para que nadie cambie una política sin querer.
        </Fijo>
      </div>
      <FormularioGrupo
        {...props}
        grupo="cotizacion"
        nombre="Cotizaciones"
        titulo="Textos de la cotización"
        ayuda="Lo que ve el cliente cuando una línea no se puede confirmar de una vez. Nunca dicen cuántas unidades hay."
      >
        <CampoGrupo campo="textoSobreStock" etiqueta="Cuando pide más unidades de las que hay" />
        <CampoGrupo campo="textoAgotado" etiqueta="Producto agotado" />
        <CampoGrupo campo="textoProximamente" etiqueta="Producto que llega próximamente" />
        <CampoGrupo
          campo="notaConfirmacion"
          etiqueta="Nota al pie de las líneas marcadas con asterisco"
        />
        <div className="border-t border-filete-claro pt-1">
          <FilaNumero
            campo="maxUnidadesLinea"
            etiqueta="Máximo de unidades por línea"
            ayuda="Evita cotizaciones con cantidades escritas por error."
            unidad="unidades"
          />
        </div>
      </FormularioGrupo>
    </div>
  );
}

// ─── Clientes y acceso ──────────────────────────────────────────────────────────────────────

function Clientes(props: PropsTema) {
  const { texto, version } = props.datos.autorizacion;
  const idTexto = useId();
  return (
    <div className="flex flex-col gap-4">
      <FormularioGrupo
        {...props}
        grupo="clientes"
        nombre="Clientes y acceso"
        titulo="Clientes y acceso"
      >
        <h3 className={SUBTITULO}>Sesión y chat</h3>
        <div>
          <FilaNumero
            campo="minutosSinUso"
            etiqueta="Cerrar la sesión del cliente tras un rato sin uso"
            ayuda="Antes le sale un aviso para seguir; después vuelve a entrar con su documento y su contraseña."
            unidad="minutos"
          />
          <FilaNumero
            campo="largoMensaje"
            etiqueta="Largo máximo de un mensaje en el chat"
            unidad="caracteres"
          />
          <FilaNumero
            campo="largoComentario"
            etiqueta="Largo máximo del comentario de un voto"
            ayuda="El comentario opcional que deja el cliente al calificar una respuesta."
            unidad="caracteres"
          />
          <Fila
            etiqueta="Verificación contra robots"
            ayuda="La casilla de Cloudflare antes de identificarse."
            control={<Etiqueta tono="bien">Siempre activa</Etiqueta>}
          />
        </div>
      </FormularioGrupo>
      <section aria-labelledby={`${idTexto}-titulo`} className={SECCION}>
        <h2 id={`${idTexto}-titulo`} className={TITULO}>
          Autorización de datos
        </h2>
        {version.startsWith('borrador') ? (
          <Aviso tono="advertencia">
            El texto actual es un borrador: falta que lo apruebe quien lleva la parte legal.
          </Aviso>
        ) : null}
        <div className="flex flex-col gap-1.5">
          <p className="flex flex-wrap items-center gap-1.5 text-[15px] font-semibold text-tinta">
            Texto que acepta quien se registra <Etiqueta>Versión {version}</Etiqueta>
          </p>
          <blockquote className="m-0 rounded-campo border-[1.5px] border-filete bg-arena-clara px-3 py-2.5 leading-normal text-tinta">
            {texto}
          </blockquote>
          <p className={AYUDA}>
            No se cambia aquí: un texto nuevo es una versión nueva y se ajusta en el sistema. Quien
            se registre después acepta la nueva; los que ya se registraron conservan la que
            aceptaron.
          </p>
        </div>
      </section>
    </div>
  );
}

// ─── Seguridad del panel ────────────────────────────────────────────────────────────────────

function Seguridad(props: PropsTema) {
  return (
    <FormularioGrupo
      {...props}
      grupo="seguridad"
      nombre="Seguridad del panel"
      titulo="Seguridad del panel"
      ayuda="Cada campo tiene un tope para que nadie deje el panel desprotegido: los tiempos solo se acortan y el bloqueo solo se alarga."
    >
      <h3 className={SUBTITULO}>Sesiones</h3>
      <div>
        <FilaNumero
          campo="minutosSinUso"
          etiqueta="Cerrar la sesión tras un rato sin uso"
          unidad="minutos"
        />
        <FilaNumero
          campo="horasMaximas"
          etiqueta="Duración máxima de una sesión"
          ayuda="Aunque se esté usando."
          unidad="horas"
        />
        <FilaNumero
          campo="minutosReautenticacion"
          etiqueta="Confirmar la identidad vale por"
          ayuda="Tiempo en que puede guardar cambios sensibles sin volver a confirmar."
          unidad="minutos"
        />
        <FilaNumero
          campo="minutosCodigoApp"
          etiqueta="Tiempo para escribir el código de la app"
          ayuda="Después de escribir la contraseña."
          unidad="minutos"
        />
      </div>
      <h3 className={SUBTITULO}>Bloqueo por intentos fallidos</h3>
      <div>
        <FilaNumero
          campo="intentosBloqueo"
          etiqueta="Bloquear la cuenta tras"
          unidad="intentos fallidos"
        />
        <FilaNumero
          campo="minutosPrimerBloqueo"
          etiqueta="Primer bloqueo"
          ayuda="Cada fallo de más duplica el bloqueo, hasta 24 horas."
          unidad="minutos"
        />
      </div>
    </FormularioGrupo>
  );
}

// ─── Inteligencia artificial ────────────────────────────────────────────────────────────────

function EnlaceTarjeta({ href, titulo, ayuda }: { href: string; titulo: string; ayuda: string }) {
  return (
    <Link
      href={href}
      className={`flex min-h-11 items-center gap-3.5 rounded-xl border-[1.5px] border-borde-campo bg-white px-4 py-3.5 text-tinta no-underline hover:border-indigo hover:bg-lila ${FOCO}`}
    >
      <span className="flex flex-col gap-0.5">
        <b className="font-semibold">{titulo}</b>
        <span className={AYUDA}>{ayuda}</span>
      </span>
      <span className="ml-auto text-indigo">
        <Icono tamano={22}>
          <path d="M5 12h14M13 6l6 6-6 6" />
        </Icono>
      </span>
    </Link>
  );
}

function InteligenciaArtificial(props: PropsTema) {
  const { frenos } = props.datos;
  return (
    <div className="flex flex-col gap-4">
      <FormularioGrupo
        {...props}
        grupo="ia"
        nombre="Inteligencia artificial"
        titulo="Funciones de mejora de la IA"
        ayuda="Vienen apagadas. Enciéndalas cuando la autorización de datos las cubra."
      >
        <div>
          <FilaInterruptor
            campo="evaluador"
            etiqueta="Calificar las conversaciones terminadas"
            ayuda="El evaluador revisa cada conversación con la rúbrica de 7 criterios. Gasta IA."
            frenado={frenos.evaluador}
          />
          <FilaInterruptor
            campo="comentariosOptimizador"
            etiqueta="Usar los comentarios de los clientes en el optimizador"
            ayuda="Solo de clientes que cargó Interoffice y que aceptaron la autorización de datos; no cuentan los que se registraron solos."
            frenado={frenos.comentariosOptimizador}
          />
          <FilaInterruptor
            campo="memoriaDesdeConversacion"
            etiqueta="Crear casos de la memoria desde una conversación"
            ayuda="Sin datos personales, precios ni promesas."
            frenado={frenos.memoriaDesdeConversacion}
          />
          <FilaNumero
            campo="diasVigenciaMedicion"
            etiqueta="Una medición con el set dorado vale por"
            ayuda="Pasado ese tiempo, aprobar una propuesta pide medirla de nuevo."
            unidad="días"
          />
        </div>
      </FormularioGrupo>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(300px,100%),1fr))] gap-3">
        <EnlaceTarjeta
          href="/ia/gasto"
          titulo="Tope mensual y alertas del gasto"
          ayuda="Se ajustan en Gasto de la IA."
        />
        <EnlaceTarjeta
          href="/ia"
          titulo="Claves, modelos y prompts"
          ayuda="Se ajustan en Agentes y claves."
        />
      </div>
    </div>
  );
}

// ─── Importaciones ──────────────────────────────────────────────────────────────────────────

function Importaciones(props: PropsTema) {
  return (
    <FormularioGrupo
      {...props}
      grupo="importaciones"
      nombre="Importaciones"
      titulo="Importaciones de Excel"
      ayuda="Límites para subir archivos. Protegen al servidor de archivos enormes o de muchas subidas seguidas."
    >
      <div>
        <FilaNumero campo="megasArchivo" etiqueta="Tamaño máximo del archivo" unidad="MB" />
        <FilaNumero
          campo="subidasPorHora"
          etiqueta="Subidas por hora de cada administrador"
          unidad="subidas"
        />
        <FilaNumero
          campo="abiertasPorAdmin"
          etiqueta="Importaciones abiertas a la vez por administrador"
          ayuda="Las que esperan que las aplique o las descarte."
          unidad="importaciones"
        />
        <FilaNumero
          campo="horasVistaPrevia"
          etiqueta="La vista previa vence en"
          ayuda="Si no la aplica en ese tiempo, hay que subir el archivo otra vez."
          unidad="horas"
        />
      </div>
    </FormularioGrupo>
  );
}
