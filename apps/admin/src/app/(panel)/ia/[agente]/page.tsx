'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { type FormEvent, type RefObject, useRef, useState } from 'react';
import {
  ENLACE,
  Encabezado,
  ErrorCarga,
  Etiqueta,
  FILA,
  TD,
  TH,
  Tabla,
} from '../../../../componentes/tabla';
import {
  AreaTexto,
  Aviso,
  Boton,
  Campo,
  Confirmacion,
  RegionMensaje,
  Selector,
  Tarjeta,
} from '../../../../componentes/ui';
import { segmento } from '../../../../lib/api';
import { fechaHora } from '../../../../lib/catalogo';
import { useConsulta, useEnvio } from '../../../../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../../../../lib/errores';
import { useValores } from '../../../../lib/formulario';
import {
  AGENTE,
  type Agente,
  type ConfigAgente,
  type DetallePrompt,
  errorDePrompt,
  esAgente,
  type EstadoPrompt,
  type FilaAgente,
  MAX_PROMPT,
  MAX_TOKENS,
  NOMBRE_AUTOR,
  NOMBRE_ESTADO,
  NOMBRE_PROVEEDOR,
  PROVEEDORES,
  textoTemperatura,
  validarAgente,
  type VersionPrompt,
} from '../../../../lib/ia';
import { useSesion } from '../../../../lib/sesion';
import { useTitulo } from '../../../../lib/titulo';

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };

const TONO_ESTADO: Record<EstadoPrompt, 'bien' | 'neutro' | 'alerta' | 'apagado'> = {
  ACTIVA: 'bien',
  BORRADOR: 'neutro',
  PROPUESTA: 'alerta',
  ARCHIVADA: 'apagado',
};

export default function PaginaAgente() {
  const { agente } = useParams<{ agente: string }>();
  const valido = esAgente(agente);
  useTitulo(valido ? AGENTE[agente].nombre : null, 'Inteligencia artificial');

  const volver = (
    <Link href="/ia" className={`text-sm ${ENLACE}`}>
      Volver a inteligencia artificial
    </Link>
  );
  if (!valido) {
    return (
      <div className="flex flex-col gap-4">
        {volver}
        <h1 className="text-2xl font-semibold text-neutral-900">Agente no encontrado</h1>
        <p className="text-neutral-700">La dirección no corresponde a un agente de IA.</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      {volver}
      <div>
        <h1 className="text-2xl font-semibold text-neutral-900">{AGENTE[agente].nombre}</h1>
        <p className="mt-1 text-neutral-700">{AGENTE[agente].tarea}</p>
      </div>
      <Detalle agente={agente} />
    </div>
  );
}

function Detalle({ agente }: { agente: Agente }) {
  const agentes = useConsulta<{ filas: FilaAgente[] }>('ia/agentes');
  const fila = agentes.datos?.filas.find((f) => f.agente === agente) ?? null;
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);

  return (
    <>
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />
      <Tarjeta>
        <h2 className="text-lg font-semibold text-neutral-900">Modelo</h2>
        <div className="mt-4">
          {agentes.error ? (
            <ErrorCarga
              mensaje={agentes.error}
              alReintentar={agentes.recargar}
              desactualizado={fila !== null}
            />
          ) : null}
          {fila === null ? (
            agentes.error ? null : (
              <p role="status" className="text-neutral-700">
                Cargando configuración…
              </p>
            )
          ) : (
            <FormularioModelo
              agente={agente}
              fila={fila}
              alGuardar={() => {
                setMensaje({ texto: 'Modelo del agente guardado.', tono: 'exito' });
                agentes.recargar();
              }}
            />
          )}
        </div>
      </Tarjeta>
      <Prompts
        agente={agente}
        alActivar={(version) => {
          setMensaje({ texto: `La versión ${version} es ahora la activa.`, tono: 'exito' });
          agentes.recargar();
        }}
      />
    </>
  );
}

function FormularioModelo({
  agente,
  fila,
  alGuardar,
}: {
  agente: Agente;
  fila: FilaAgente;
  alGuardar: () => void;
}) {
  const { pedir } = useSesion();
  const config = fila.config;
  const { valores, cambiar, marcarGuardado } = useValores(
    {
      proveedor: config?.proveedor ?? '',
      modelo: config?.modelo ?? '',
      temperatura: config ? textoTemperatura(config.temperatura) : '',
      maxTokens: config ? String(config.maxTokens) : '',
    },
    config?.updatedAt ?? 'nuevo',
  );
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const { ocupado, ejecutar } = useEnvio();

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const formulario = evento.currentTarget;
    const enfocar = (campo: string | undefined) => {
      if (campo) formulario.querySelector<HTMLElement>(`[name="${campo}"]`)?.focus();
    };
    void ejecutar(async () => {
      setMensaje(null);
      const resultado = validarAgente(valores);
      if (resultado.errores) {
        setErrores(resultado.errores);
        setMensaje({ texto: 'Revise los campos marcados.', tono: 'error' });
        enfocar(Object.keys(resultado.errores)[0]);
        return;
      }
      setErrores({});
      try {
        await pedir<ConfigAgente>(`ia/agentes/${segmento(agente)}`, {
          metodo: 'PUT',
          cuerpo: resultado.datos,
        });
        marcarGuardado();
        alGuardar();
      } catch (error) {
        const porCampo = erroresPorCampo(error);
        setErrores(porCampo);
        setMensaje(
          Object.keys(porCampo).length > 0
            ? { texto: 'Revise los campos marcados.', tono: 'error' }
            : resultadoDeError(error),
        );
        enfocar(Object.keys(porCampo)[0]);
      }
    });
  }

  const sinClave = config !== null && !fila.proveedorConClave;
  return (
    <form onSubmit={enviar} noValidate className="flex max-w-2xl flex-col gap-4">
      {config === null ? (
        <Aviso tono="info">Este agente aún no tiene modelo. Elija uno y guárdelo.</Aviso>
      ) : null}
      {sinClave ? (
        <Aviso
          tono="advertencia"
          titulo={`Falta la clave de ${NOMBRE_PROVEEDOR[config.proveedor]}`}
        >
          <p>
            Este agente no podrá responder hasta que se guarde una clave del proveedor en{' '}
            <Link href="/ia" className={ENLACE}>
              Inteligencia artificial
            </Link>
            .
          </p>
        </Aviso>
      ) : null}
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      <Selector
        etiqueta="Proveedor"
        name="proveedor"
        {...(config === null ? { vacia: 'Elija un proveedor' } : {})}
        opciones={PROVEEDORES.map((p) => [p, NOMBRE_PROVEEDOR[p]] as const)}
        value={valores.proveedor}
        onChange={(e) => cambiar('proveedor', e.target.value)}
        error={errores['proveedor'] ?? null}
      />
      <Campo
        etiqueta="Modelo"
        name="modelo"
        maxLength={100}
        autoComplete="off"
        spellCheck={false}
        value={valores.modelo}
        onChange={(e) => cambiar('modelo', e.target.value)}
        error={errores['modelo'] ?? null}
        ayuda="El nombre exacto que da el proveedor en su documentación."
      />
      <Campo
        etiqueta="Temperatura"
        name="temperatura"
        inputMode="decimal"
        autoComplete="off"
        value={valores.temperatura}
        onChange={(e) => cambiar('temperatura', e.target.value)}
        error={errores['temperatura'] ?? null}
        ayuda="De 0 a 2. Más baja, respuestas más previsibles; más alta, más variadas."
      />
      <Campo
        etiqueta="Tope de tokens por respuesta"
        name="maxTokens"
        inputMode="numeric"
        autoComplete="off"
        value={valores.maxTokens}
        onChange={(e) => cambiar('maxTokens', e.target.value)}
        error={errores['maxTokens'] ?? null}
        ayuda={`Un número entero de 1 a ${MAX_TOKENS.toLocaleString('es-CO')}.`}
      />
      <div>
        <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
          Guardar modelo
        </Boton>
      </div>
    </form>
  );
}

/** Las versiones del prompt del agente, la elegida y el editor de borradores. */
function Prompts({ agente, alActivar }: { agente: Agente; alActivar: (version: number) => void }) {
  const versiones = useConsulta<{ filas: VersionPrompt[] }>(
    `ia/prompts?agente=${encodeURIComponent(agente)}`,
  );
  const filas = versiones.datos?.filas ?? null;
  const [elegida, setElegida] = useState<string | null>(null);
  /** El texto de partida de un borrador nuevo (`null`: no se está creando uno). */
  const [nuevo, setNuevo] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const titulo = useRef<HTMLHeadingElement>(null);

  // Sin elección, se muestra la activa (o la más reciente).
  const idVista =
    elegida ?? filas?.find((f) => f.estado === 'ACTIVA')?.id ?? filas?.[0]?.id ?? null;
  const detalle = useConsulta<DetallePrompt>(
    idVista && nuevo === null ? `ia/prompts/${segmento(idVista)}` : null,
  );

  function enfocarVista() {
    setTimeout(() => titulo.current?.focus(), 0);
  }

  function alCambiar(texto: string, id: string | null) {
    setMensaje({ texto, tono: 'exito' });
    setElegida(id);
    setNuevo(null);
    versiones.recargar();
    detalle.recargar();
    enfocarVista();
  }

  return (
    <Tarjeta>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-neutral-900">Prompt</h2>
        {nuevo === null ? (
          <Boton
            variante="secundario"
            onClick={() => {
              setMensaje(null);
              // Parte del texto de la versión que se está viendo, si ya cargó.
              setNuevo(detalle.datos?.id === idVista ? (detalle.datos?.contenido ?? '') : '');
              enfocarVista();
            }}
          >
            Nuevo borrador
          </Boton>
        ) : null}
      </div>
      <p className="mt-1 text-sm text-neutral-700">
        Cada cambio es una versión nueva. Un borrador se puede editar o borrar; al activarlo, la
        versión activa queda archivada y se puede volver a ella. Activar pide confirmar su
        identidad.
      </p>
      <div className="mt-4 flex flex-col gap-4">
        <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />
        {versiones.error ? (
          <ErrorCarga
            mensaje={versiones.error}
            alReintentar={versiones.recargar}
            desactualizado={filas !== null}
          />
        ) : null}
        {filas === null ? (
          versiones.error ? null : (
            <p role="status" className="text-neutral-700">
              Cargando versiones…
            </p>
          )
        ) : filas.length === 0 && nuevo === null ? (
          <p className="text-neutral-700">
            Este agente aún no tiene prompt. Cree el primer borrador con «Nuevo borrador».
          </p>
        ) : filas.length > 0 ? (
          <TablaVersiones
            filas={filas}
            vista={nuevo === null ? idVista : null}
            ocupada={versiones.cargando}
            alElegir={(id) => {
              setMensaje(null);
              setNuevo(null);
              setElegida(id);
              enfocarVista();
            }}
          />
        ) : null}

        {nuevo !== null ? (
          <section aria-labelledby="titulo-vista" className="flex flex-col gap-3">
            <h3
              id="titulo-vista"
              ref={titulo}
              tabIndex={-1}
              className="font-semibold text-neutral-900 focus:outline-none"
            >
              Borrador nuevo
            </h3>
            <EditorNuevo
              agente={agente}
              inicial={nuevo}
              alCrear={(creada) =>
                alCambiar(`Borrador versión ${creada.version} creado.`, creada.id)
              }
              alCancelar={() => {
                setNuevo(null);
                enfocarVista();
              }}
            />
          </section>
        ) : idVista ? (
          <section aria-labelledby="titulo-vista" className="flex flex-col gap-3">
            {detalle.error ? (
              <ErrorCarga mensaje={detalle.error} alReintentar={detalle.recargar} />
            ) : null}
            {detalle.datos && detalle.datos.id === idVista ? (
              <VistaVersion
                key={detalle.datos.id}
                titulo={titulo}
                version={detalle.datos}
                activa={filas?.find((f) => f.estado === 'ACTIVA') ?? null}
                alCambiar={alCambiar}
                alActivar={(v) => {
                  alActivar(v.version);
                  alCambiar(`Versión ${v.version} activada.`, v.id);
                }}
                alCopiar={(texto) => {
                  setMensaje(null);
                  setNuevo(texto);
                  enfocarVista();
                }}
              />
            ) : detalle.error ? null : (
              <p role="status" className="text-neutral-700">
                <span id="titulo-vista" ref={titulo} tabIndex={-1} className="focus:outline-none">
                  Cargando versión…
                </span>
              </p>
            )}
          </section>
        ) : null}
      </div>
    </Tarjeta>
  );
}

function TablaVersiones({
  filas,
  vista,
  ocupada,
  alElegir,
}: {
  filas: VersionPrompt[];
  vista: string | null;
  ocupada: boolean;
  alElegir: (id: string) => void;
}) {
  return (
    <Tabla titulo="Versiones del prompt" ocupada={ocupada}>
      <Encabezado>
        <th scope="col" className={TH}>
          Versión
        </th>
        <th scope="col" className={TH}>
          Estado
        </th>
        <th scope="col" className={TH}>
          Autor
        </th>
        <th scope="col" className={TH}>
          Creada
        </th>
        <th scope="col" className={TH}>
          <span className="sr-only">Acciones</span>
        </th>
      </Encabezado>
      <tbody>
        {filas.map((fila) => (
          <tr key={fila.id} className={`${FILA} ${fila.id === vista ? 'bg-sky-50' : ''}`}>
            <th scope="row" className={`${TD} font-medium`}>
              Versión {fila.version}
            </th>
            <td className={TD}>
              <Etiqueta tono={TONO_ESTADO[fila.estado]}>{NOMBRE_ESTADO[fila.estado]}</Etiqueta>
            </td>
            <td className={TD}>{NOMBRE_AUTOR[fila.autor]}</td>
            <td className={TD}>{fechaHora(fila.createdAt)}</td>
            <td className={TD}>
              {fila.id === vista ? (
                <span className="text-neutral-700">En pantalla</span>
              ) : (
                <Boton variante="enlace" onClick={() => alElegir(fila.id)}>
                  Ver<span className="sr-only"> versión {fila.version}</span>
                </Boton>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </Tabla>
  );
}

function ayudaLargo(texto: string): string {
  return `${texto.trim().length.toLocaleString('es-CO')} de ${MAX_PROMPT.toLocaleString('es-CO')} caracteres.`;
}

function EditorNuevo({
  agente,
  inicial,
  alCrear,
  alCancelar,
}: {
  agente: Agente;
  inicial: string;
  alCrear: (creada: DetallePrompt) => void;
  alCancelar: () => void;
}) {
  const { pedir } = useSesion();
  const [contenido, setContenido] = useState(inicial);
  const [error, setError] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const { ocupado, ejecutar } = useEnvio();

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const campo = evento.currentTarget.querySelector<HTMLElement>('[name="contenido"]');
    void ejecutar(async () => {
      setMensaje(null);
      const problema = errorDePrompt(contenido);
      setError(problema);
      if (problema) {
        campo?.focus();
        return;
      }
      try {
        alCrear(
          await pedir<DetallePrompt>('ia/prompts', {
            metodo: 'POST',
            cuerpo: { agente, contenido },
          }),
        );
      } catch (falla) {
        const porCampo = erroresPorCampo(falla);
        if (porCampo['contenido']) {
          setError(porCampo['contenido']);
          campo?.focus();
        } else setMensaje(resultadoDeError(falla));
      }
    });
  }

  return (
    <form onSubmit={enviar} noValidate className="flex flex-col gap-3">
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      <AreaTexto
        etiqueta="Texto del prompt"
        name="contenido"
        rows={18}
        spellCheck
        value={contenido}
        onChange={(e) => setContenido(e.target.value)}
        error={error}
        ayuda={ayudaLargo(contenido)}
      />
      <div className="flex flex-wrap gap-3">
        <Boton type="submit" ocupado={ocupado} textoOcupado="Creando…">
          Crear borrador
        </Boton>
        <Boton variante="secundario" onClick={alCancelar}>
          Cancelar
        </Boton>
      </div>
    </form>
  );
}

/** Una versión: editable si es borrador; si no, solo lectura con sus acciones. */
function VistaVersion({
  titulo,
  version,
  activa,
  alCambiar,
  alActivar,
  alCopiar,
}: {
  titulo: RefObject<HTMLHeadingElement | null>;
  version: DetallePrompt;
  activa: VersionPrompt | null;
  alCambiar: (texto: string, id: string | null) => void;
  alActivar: (version: DetallePrompt) => void;
  alCopiar: (texto: string) => void;
}) {
  const { pedir } = useSesion();
  const esBorrador = version.estado === 'BORRADOR';
  const [contenido, setContenido] = useState(version.contenido);
  const [guardado, setGuardado] = useState(version.contenido);
  const [error, setError] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const [confirmar, setConfirmar] = useState<'activar' | 'borrar' | null>(null);
  const { ocupado, ejecutar } = useEnvio();
  const botonActivar = useRef<HTMLButtonElement>(null);
  const botonBorrar = useRef<HTMLButtonElement>(null);
  const campo = useRef<HTMLDivElement>(null);
  const cambiado = contenido !== guardado;

  function guardar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const enfocar = () => campo.current?.querySelector<HTMLElement>('textarea')?.focus();
    void ejecutar(async () => {
      setMensaje(null);
      const problema = errorDePrompt(contenido);
      setError(problema);
      if (problema) {
        enfocar();
        return;
      }
      try {
        const editada = await pedir<DetallePrompt>(`ia/prompts/${segmento(version.id)}`, {
          metodo: 'PATCH',
          cuerpo: { contenido },
        });
        setContenido(editada.contenido);
        setGuardado(editada.contenido);
        setMensaje({ texto: 'Borrador guardado.', tono: 'exito' });
      } catch (falla) {
        const porCampo = erroresPorCampo(falla);
        if (porCampo['contenido']) {
          setError(porCampo['contenido']);
          enfocar();
        } else setMensaje(resultadoDeError(falla));
      }
    });
  }

  function cerrarConfirmacion() {
    const boton = confirmar === 'borrar' ? botonBorrar : botonActivar;
    setConfirmar(null);
    setTimeout(() => boton.current?.focus(), 0);
  }

  function activar() {
    void ejecutar(async () => {
      setMensaje(null);
      try {
        await pedir(`ia/prompts/${segmento(version.id)}/activar`, {
          metodo: 'POST',
          accion: `activar la versión ${version.version} del prompt`,
        });
        alActivar(version);
      } catch (falla) {
        setMensaje(resultadoDeError(falla));
        cerrarConfirmacion();
      }
    });
  }

  function borrar() {
    void ejecutar(async () => {
      setMensaje(null);
      try {
        await pedir(`ia/prompts/${segmento(version.id)}`, { metodo: 'DELETE' });
        alCambiar(`Borrador versión ${version.version} borrado.`, null);
      } catch (falla) {
        setMensaje(resultadoDeError(falla));
        cerrarConfirmacion();
      }
    });
  }

  const puedeActivar = esBorrador || version.estado === 'ARCHIVADA';
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h3
          id="titulo-vista"
          ref={titulo}
          tabIndex={-1}
          className="font-semibold text-neutral-900 focus:outline-none"
        >
          Versión {version.version}
        </h3>
        <Etiqueta tono={TONO_ESTADO[version.estado]}>{NOMBRE_ESTADO[version.estado]}</Etiqueta>
      </div>
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      {version.estado === 'PROPUESTA' ? (
        <Aviso tono="info">
          Es una propuesta del optimizador: no se activa desde aquí. Puede copiarla a un borrador.
        </Aviso>
      ) : null}
      <form onSubmit={guardar} noValidate className="flex flex-col gap-3">
        <div ref={campo}>
          <AreaTexto
            etiqueta="Texto del prompt"
            name="contenido"
            rows={18}
            readOnly={!esBorrador}
            spellCheck={esBorrador}
            value={contenido}
            onChange={(e) => setContenido(e.target.value)}
            error={error}
            ayuda={
              esBorrador
                ? `${ayudaLargo(contenido)}${cambiado ? ' Hay cambios sin guardar.' : ''}`
                : 'Solo lectura: una versión que no es borrador no se edita.'
            }
          />
        </div>
        {confirmar === null ? (
          <div className="flex flex-wrap gap-3">
            {esBorrador ? (
              <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
                Guardar borrador
              </Boton>
            ) : null}
            {puedeActivar ? (
              <Boton
                ref={botonActivar}
                variante={esBorrador ? 'secundario' : 'principal'}
                onClick={() => {
                  if (cambiado) {
                    setMensaje({
                      texto: 'Guarde los cambios del borrador antes de activarlo.',
                      tono: 'error',
                    });
                    return;
                  }
                  setMensaje(null);
                  setConfirmar('activar');
                }}
              >
                {esBorrador ? 'Activar esta versión' : 'Volver a esta versión'}
              </Boton>
            ) : null}
            <Boton variante="secundario" onClick={() => alCopiar(contenido)}>
              Copiar a un borrador nuevo
            </Boton>
            {esBorrador ? (
              <Boton
                ref={botonBorrar}
                variante="secundario"
                onClick={() => {
                  setMensaje(null);
                  setConfirmar('borrar');
                }}
              >
                Borrar borrador
              </Boton>
            ) : null}
          </div>
        ) : null}
      </form>
      {confirmar === 'activar' ? (
        <Confirmacion
          titulo={`¿Activar la versión ${version.version}?`}
          textoConfirmar="Activar"
          textoOcupado="Activando…"
          ocupado={ocupado}
          peligro={false}
          alConfirmar={activar}
          alCancelar={cerrarConfirmacion}
        >
          <p>
            El agente usará esta versión.
            {activa && activa.id !== version.id
              ? ` La versión ${activa.version}, activa ahora, queda archivada y puede volver a ella.`
              : ''}
          </p>
        </Confirmacion>
      ) : null}
      {confirmar === 'borrar' ? (
        <Confirmacion
          titulo={`¿Borrar el borrador versión ${version.version}?`}
          textoConfirmar="Borrar"
          textoOcupado="Borrando…"
          ocupado={ocupado}
          alConfirmar={borrar}
          alCancelar={cerrarConfirmacion}
        >
          <p>El texto de este borrador se pierde.</p>
        </Confirmacion>
      ) : null}
    </>
  );
}
