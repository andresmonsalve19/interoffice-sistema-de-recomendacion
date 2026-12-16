'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { type FormEvent, type RefObject, useEffect, useRef, useState } from 'react';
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
  FOCO,
  RegionMensaje,
  Selector,
  Tarjeta,
} from '../../../../componentes/ui';
import { ErrorPanel, segmento } from '../../../../lib/api';
import { fechaHora } from '../../../../lib/catalogo';
import { useConsulta, useEnvio } from '../../../../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../../../../lib/errores';
import { useValores } from '../../../../lib/formulario';
import {
  AGENTE,
  type Agente,
  type ConfigAgente,
  describirPrueba,
  type DetallePrompt,
  type FilaAgente,
  huellaDe,
  type ListadoPrompts,
  MAX_PROMPT,
  MAX_TOKENS,
  NOMBRE_AUTOR,
  NOMBRE_ESTADO,
  NOMBRE_PROVEEDOR,
  type ResultadoPrueba,
  PROVEEDORES,
  SUGERIDO_AGENTE,
  errorDePrompt,
  esAgente,
  type EstadoPrompt,
  validarAgente,
  type VersionPrompt,
  textoEntero,
  textoTemperatura,
} from '../../../../lib/ia';
import { CampoModelo } from '../../../../componentes/campo-modelo';
import { useSesion } from '../../../../lib/sesion';
import { useTitulo } from '../../../../lib/titulo';

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };

const TONO_ESTADO: Record<EstadoPrompt, 'bien' | 'neutro' | 'alerta' | 'apagado'> = {
  ACTIVA: 'bien',
  BORRADOR: 'neutro',
  PROPUESTA: 'alerta',
  ARCHIVADA: 'apagado',
  DESCARTADA: 'apagado',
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

  return (
    <>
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
            <FormularioModelo agente={agente} fila={fila} alGuardar={agentes.recargar} />
          )}
        </div>
      </Tarjeta>
      {fila?.config ? <Prueba agente={agente} /> : null}
      {/* Activar cambia el prompt activo del agente: solo se vuelve a leer, sin otro aviso. */}
      <Prompts agente={agente} alActivar={agentes.recargar} />
    </>
  );
}

/**
 * Prueba el modelo guardado con un mensaje fijo, sin el prompt ni datos del negocio (tarea 5.1):
 * así se ve si la clave y el nombre del modelo sirven, y si respondió el respaldo. También prueba
 * el modelo económico del presupuesto (5.5) con los ajustes de este agente, antes del tope.
 */
function Prueba({ agente }: { agente: Agente }) {
  const { pedir } = useSesion();
  const { ocupado, ejecutar } = useEnvio();
  const [resultado, setResultado] = useState<{
    respuesta: ResultadoPrueba;
    economico: boolean;
  } | null>(null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const descripcion = resultado
    ? describirPrueba(resultado.respuesta, { economico: resultado.economico })
    : null;

  function probar(economico: boolean) {
    void ejecutar(async () => {
      setMensaje(null);
      setResultado(null);
      const consulta = economico ? '?modelo=economico' : '';
      try {
        const respuesta = await pedir<ResultadoPrueba>(
          `ia/agentes/${segmento(agente)}/probar${consulta}`,
          { metodo: 'POST' },
        );
        setResultado({ respuesta, economico });
      } catch (falla) {
        setMensaje(resultadoDeError(falla));
      }
    });
  }

  return (
    <Tarjeta>
      <h2 className="text-lg font-semibold text-neutral-900">Probar el modelo</h2>
      <p className="mt-2 text-sm text-neutral-700">
        Envía un mensaje corto, sin el prompt ni datos de clientes, al modelo guardado (y a su
        respaldo si el principal falla). Cuesta unos pocos tokens y queda en el gasto y en la
        auditoría. «Probar el modelo económico» prueba, sin respaldo, el que la IA usa al llegar al
        tope si el presupuesto dice seguir con un modelo económico.
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <Boton
          variante="secundario"
          ocupado={ocupado}
          textoOcupado="Probando…"
          onClick={() => probar(false)}
        >
          Probar
        </Boton>
        <Boton
          variante="secundario"
          ocupado={ocupado}
          textoOcupado="Probando…"
          onClick={() => probar(true)}
        >
          Probar el modelo económico
        </Boton>
      </div>
      <div className="mt-4">
        <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
        <div role="status" aria-atomic="true">
          {descripcion ? (
            <Aviso tono={descripcion.tono} titulo={descripcion.titulo}>
              {descripcion.lineas.length === 1 ? (
                <p>{descripcion.lineas[0]}</p>
              ) : descripcion.lineas.length > 1 ? (
                <ul className="list-disc space-y-1 pl-5">
                  {descripcion.lineas.map((linea) => (
                    <li key={linea}>{linea}</li>
                  ))}
                </ul>
              ) : null}
            </Aviso>
          ) : null}
        </div>
      </div>
    </Tarjeta>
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
      // Sin modelo guardado, el formulario propone la temperatura y el tope (context/12 B79).
      temperatura: textoTemperatura(config?.temperatura ?? SUGERIDO_AGENTE[agente].temperatura),
      maxTokens: textoEntero(config?.maxTokens ?? SUGERIDO_AGENTE[agente].maxTokens),
      proveedorRespaldo: config?.proveedorRespaldo ?? '',
      modeloRespaldo: config?.modeloRespaldo ?? '',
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
      const datos = resultado.datos;
      if (
        config &&
        config.proveedor === datos.proveedor &&
        config.modelo === datos.modelo &&
        config.temperatura === datos.temperatura &&
        config.maxTokens === datos.maxTokens &&
        config.proveedorRespaldo === (datos.respaldo?.proveedor ?? null) &&
        config.modeloRespaldo === (datos.respaldo?.modelo ?? null)
      ) {
        setMensaje({ texto: 'No hay cambios que guardar.', tono: 'info' });
        return;
      }
      try {
        await pedir<ConfigAgente>(`ia/agentes/${segmento(agente)}`, {
          metodo: 'PUT',
          cuerpo: datos,
          accion: `cambiar el modelo de ${AGENTE[agente].nombre}`,
        });
        marcarGuardado();
        setMensaje({ texto: 'Modelo del agente guardado.', tono: 'exito' });
        alGuardar();
      } catch (error) {
        // La API marca el respaldo como `respaldo.modelo`; aquí el campo es `modeloRespaldo`.
        const { respaldo, ...porCampo } = erroresPorCampo(error);
        if (respaldo) porCampo['modeloRespaldo'] = respaldo;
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
        <Aviso tono="info">
          Este agente aún no tiene modelo. Elija el proveedor y el modelo, y guárdelo: la
          temperatura y el tope de tokens ya traen un valor sugerido.
        </Aviso>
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
      <p className="text-sm text-neutral-700">
        Elegir otro proveedor o modelo, principal o de respaldo, o subir el tope de tokens, pide
        confirmar su identidad.
      </p>
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      <Selector
        etiqueta="Proveedor"
        name="proveedor"
        {...(config === null ? { vacia: 'Elija un proveedor' } : {})}
        opciones={PROVEEDORES.map((p) => [p, NOMBRE_PROVEEDOR[p]] as const)}
        value={valores.proveedor}
        onChange={(e) => {
          // El modelo de un proveedor no sirve en otro: al cambiarlo se vuelve a elegir, y al
          // volver al proveedor guardado vuelve su modelo.
          const elegido = e.target.value;
          if (elegido !== valores.proveedor) {
            cambiar('modelo', elegido === config?.proveedor ? config.modelo : '');
          }
          cambiar('proveedor', elegido);
        }}
        error={errores['proveedor'] ?? null}
      />
      <CampoModelo
        key={`principal-${valores.proveedor}`}
        etiqueta="Modelo"
        name="modelo"
        proveedor={valores.proveedor}
        value={valores.modelo}
        onChange={(modelo) => cambiar('modelo', modelo)}
        error={errores['modelo'] ?? null}
      />
      <Campo
        etiqueta="Temperatura"
        name="temperatura"
        inputMode="decimal"
        autoComplete="off"
        value={valores.temperatura}
        onChange={(e) => cambiar('temperatura', e.target.value)}
        error={errores['temperatura'] ?? null}
        ayuda="De 0 a 2, con hasta 2 decimales. Más baja, respuestas más previsibles; más alta, más variadas."
      />
      <Campo
        etiqueta="Tope de tokens por respuesta"
        name="maxTokens"
        inputMode="numeric"
        autoComplete="off"
        value={valores.maxTokens}
        onChange={(e) => cambiar('maxTokens', e.target.value)}
        error={errores['maxTokens'] ?? null}
        ayuda={`Un número entero de 1 a ${textoEntero(MAX_TOKENS)}.`}
      />
      <fieldset className="flex flex-col gap-4 border-t border-neutral-200 pt-4">
        <legend className="text-base font-semibold text-neutral-900">Modelo de respaldo</legend>
        <p className="text-sm text-neutral-700">
          Si el modelo principal falla o no responde, el agente pasa a este. Use otro proveedor para
          que una caída no los afecte a los dos.
        </p>
        <Selector
          etiqueta="Proveedor del respaldo"
          name="proveedorRespaldo"
          vacia="Sin respaldo"
          opciones={PROVEEDORES.map((p) => [p, NOMBRE_PROVEEDOR[p]] as const)}
          value={valores.proveedorRespaldo}
          onChange={(e) => {
            const elegido = e.target.value;
            if (elegido !== valores.proveedorRespaldo) {
              cambiar(
                'modeloRespaldo',
                elegido !== '' && elegido === config?.proveedorRespaldo
                  ? (config.modeloRespaldo ?? '')
                  : '',
              );
            }
            cambiar('proveedorRespaldo', elegido);
          }}
          error={errores['proveedorRespaldo'] ?? null}
        />
        {valores.proveedorRespaldo === '' && valores.modeloRespaldo === '' ? null : (
          <CampoModelo
            key={`respaldo-${valores.proveedorRespaldo}`}
            etiqueta="Modelo del respaldo"
            name="modeloRespaldo"
            proveedor={valores.proveedorRespaldo}
            value={valores.modeloRespaldo}
            onChange={(modelo) => cambiar('modeloRespaldo', modelo)}
            error={errores['modeloRespaldo'] ?? null}
            ayuda="Si no quiere respaldo, elija «Sin respaldo» en el proveedor."
          />
        )}
      </fieldset>
      <div>
        <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
          Guardar modelo
        </Boton>
      </div>
    </form>
  );
}

const AVISO_SIN_GUARDAR =
  'Hay cambios sin guardar en el texto. Guárdelos, o descártelos, antes de pasar a otra versión.';

/** Las versiones del prompt del agente, la elegida y el editor de borradores. */
function Prompts({ agente, alActivar }: { agente: Agente; alActivar: () => void }) {
  const versiones = useConsulta<ListadoPrompts>(`ia/prompts?agente=${encodeURIComponent(agente)}`);
  const filas = versiones.datos?.filas ?? null;
  const activa = versiones.datos?.activa ?? null;
  const anterior = versiones.datos?.anterior ?? null;
  const [elegida, setElegida] = useState<string | null>(null);
  /** El borrador nuevo: su texto de partida y de qué versión sale (`null`: no se crea uno). */
  const [nuevo, setNuevo] = useState<{ texto: string; desde: number | null } | null>(null);
  /** El botón al que vuelve el foco si se cancela el borrador nuevo. */
  const [volverA, setVolverA] = useState<'nuevo' | 'copiar'>('nuevo');
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  /** Hay texto escrito y sin guardar (en la versión en pantalla o en el borrador nuevo). */
  const [sucio, setSucio] = useState(false);
  const titulo = useRef<HTMLHeadingElement>(null);
  const botonNuevo = useRef<HTMLButtonElement>(null);

  // Sin elección, se muestra la activa (o la más reciente).
  const idVista = elegida ?? activa?.id ?? filas?.[0]?.id ?? null;
  const filaVista =
    (idVista &&
      (filas?.find((f) => f.id === idVista) ?? (activa?.id === idVista ? activa : null))) ||
    null;
  // La versión en pantalla sigue leída mientras se escribe un borrador nuevo: al cancelar vuelve
  // sin esperar, y el foco puede regresar a «Copiar a un borrador nuevo».
  const detalle = useConsulta<DetallePrompt>(idVista ? `ia/prompts/${segmento(idVista)}` : null);

  // Cerrar la pestaña o recargar con texto sin guardar: el navegador pregunta antes.
  useEffect(() => {
    if (!sucio) return;
    const avisar = (evento: BeforeUnloadEvent) => evento.preventDefault();
    window.addEventListener('beforeunload', avisar);
    return () => window.removeEventListener('beforeunload', avisar);
  }, [sucio]);

  function enfocarVista() {
    setTimeout(() => titulo.current?.focus(), 0);
  }

  /** Cambiar lo que está en pantalla; no si se perdería texto sin guardar. */
  function puedeSalir(aviso: string = AVISO_SIN_GUARDAR): boolean {
    if (!sucio) return true;
    setMensaje({ texto: aviso, tono: 'error' });
    return false;
  }

  function alCambiar(texto: string, id: string | null) {
    setMensaje({ texto, tono: 'exito' });
    setSucio(false);
    setElegida(id);
    setNuevo(null);
    versiones.recargar();
    detalle.recargar();
    enfocarVista();
  }

  function abrirNuevo(texto: string, desde: number | null, origen: 'nuevo' | 'copiar') {
    if (!puedeSalir()) return;
    setMensaje(null);
    setVolverA(origen);
    setNuevo({ texto, desde });
    enfocarVista();
  }

  const tituloVista =
    nuevo !== null
      ? nuevo.desde === null
        ? 'Borrador nuevo'
        : `Borrador nuevo, desde la versión ${nuevo.desde}`
      : filaVista
        ? `Versión ${filaVista.version} · ${NOMBRE_ESTADO[filaVista.estado]}`
        : 'Versión';
  const vistaCargada =
    detalle.datos !== null && detalle.datos.id === idVista ? detalle.datos : null;

  return (
    <Tarjeta>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-neutral-900">Prompt</h2>
        {nuevo === null ? (
          <Boton
            ref={botonNuevo}
            variante="secundario"
            onClick={() =>
              // Parte del texto de la versión que se está viendo, si ya cargó.
              vistaCargada
                ? abrirNuevo(vistaCargada.contenido, vistaCargada.version, 'nuevo')
                : abrirNuevo('', null, 'nuevo')
            }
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
        {activa && anterior && nuevo === null ? (
          <VolverAtras
            // Otra pareja (alguien activó otra versión) es otra confirmación.
            key={`${activa.id}:${anterior.id}`}
            agente={agente}
            activa={activa}
            anterior={anterior}
            puedeSalir={puedeSalir}
            alEmpezar={() => setMensaje(null)}
            alVolver={() => {
              alActivar();
              alCambiar(
                `Se volvió a la versión ${anterior.version}: es ahora la activa.`,
                anterior.id,
              );
            }}
            alFallar={(falla) => {
              setMensaje(resultadoDeError(falla));
              if (falla instanceof ErrorPanel && (falla.estado === 404 || falla.estado === 409)) {
                versiones.recargar();
                detalle.recargar();
                // El botón puede desaparecer con la recarga: el foco va a la vista.
                enfocarVista();
                return true;
              }
              return false;
            }}
          />
        ) : null}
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
              if (!puedeSalir()) return;
              setMensaje(null);
              setNuevo(null);
              setElegida(id);
              enfocarVista();
            }}
          />
        ) : null}

        {nuevo !== null || idVista ? (
          <section aria-labelledby="titulo-vista" className="flex flex-col gap-3">
            {/* El título no se desmonta mientras carga: el foco que se le da no se pierde. */}
            <h3
              id="titulo-vista"
              ref={titulo}
              tabIndex={-1}
              className={`rounded-sm font-semibold text-neutral-900 ${FOCO}`}
            >
              {tituloVista}
            </h3>
            {nuevo !== null ? (
              <EditorNuevo
                agente={agente}
                inicial={nuevo.texto}
                alEnsuciar={setSucio}
                alCrear={(creada) =>
                  alCambiar(`Borrador versión ${creada.version} creado.`, creada.id)
                }
                alCancelar={() => {
                  setSucio(false);
                  setMensaje(null);
                  setNuevo(null);
                  setTimeout(() => {
                    const destino =
                      volverA === 'copiar'
                        ? document.getElementById('copiar-a-borrador')
                        : botonNuevo.current;
                    (destino ?? titulo.current)?.focus();
                  }, 0);
                }}
              />
            ) : (
              <>
                {detalle.error ? (
                  <ErrorCarga mensaje={detalle.error} alReintentar={detalle.recargar} />
                ) : null}
                {vistaCargada ? (
                  <VistaVersion
                    // Otro estado (activada, archivada) es otra vista: sin confirmaciones abiertas.
                    key={`${vistaCargada.id}:${vistaCargada.estado}`}
                    titulo={titulo}
                    version={vistaCargada}
                    activa={activa}
                    alEnsuciar={setSucio}
                    alGuardar={(editada) => {
                      detalle.actualizar(() => editada);
                      setSucio(false);
                    }}
                    alBorrar={(borrada) => {
                      // Fuera de la lista ya, para no pedir una versión que no existe.
                      versiones.actualizar((d) => ({
                        ...d,
                        filas: d.filas.filter((f) => f.id !== borrada.id),
                      }));
                      alCambiar(`Borrador versión ${borrada.version} borrado.`, null);
                    }}
                    alActivar={(v) => {
                      alActivar();
                      alCambiar(`La versión ${v.version} es ahora la activa.`, v.id);
                    }}
                    alDesactualizarse={() => {
                      versiones.recargar();
                      detalle.recargar();
                    }}
                    alCopiar={(texto) => abrirNuevo(texto, vistaCargada.version, 'copiar')}
                  />
                ) : detalle.error ? null : (
                  <p role="status" className="text-neutral-700">
                    Cargando versión…
                  </p>
                )}
              </>
            )}
          </section>
        ) : null}
      </div>
    </Tarjeta>
  );
}

/**
 * Volver atrás en un clic (tarea 7.4): activa la versión archivada más reciente. Lleva los ids
 * de la activa y la anterior que se ven: si otro admin cambió el prompt, la API no hace nada.
 */
function VolverAtras({
  agente,
  activa,
  anterior,
  puedeSalir,
  alEmpezar,
  alVolver,
  alFallar,
}: {
  agente: Agente;
  activa: VersionPrompt;
  anterior: VersionPrompt;
  puedeSalir: (aviso?: string) => boolean;
  alEmpezar: () => void;
  alVolver: () => void;
  /** Devuelve si se recargó: entonces el foco ya fue a otra parte. */
  alFallar: (falla: unknown) => boolean;
}) {
  const { pedir } = useSesion();
  const { ocupado, ejecutar } = useEnvio();
  const [confirmar, setConfirmar] = useState(false);
  const boton = useRef<HTMLButtonElement>(null);

  function cerrar() {
    setConfirmar(false);
    setTimeout(() => boton.current?.focus(), 0);
  }

  function volver() {
    void ejecutar(async () => {
      alEmpezar();
      try {
        await pedir('ia/prompts/volver-atras', {
          metodo: 'POST',
          cuerpo: { agente, activaId: activa.id, anteriorId: anterior.id },
          accion: `volver a la versión ${anterior.version} del prompt`,
        });
        setConfirmar(false);
        alVolver();
      } catch (falla) {
        if (alFallar(falla)) setConfirmar(false);
        else cerrar();
      }
    });
  }

  const retirada = anterior.archivadaAt ? ` y se retiró el ${fechaHora(anterior.archivadaAt)}` : '';
  const origenAnterior = `La versión ${anterior.version} la escribió ${
    anterior.autor === 'OPTIMIZADOR' ? 'el optimizador (la IA)' : 'un administrador'
  }${retirada}.`;

  if (confirmar) {
    return (
      <Confirmacion
        titulo={`¿Volver a la versión ${anterior.version}?`}
        textoConfirmar={`Volver a la versión ${anterior.version}`}
        textoOcupado="Volviendo…"
        ocupado={ocupado}
        peligro={false}
        alConfirmar={volver}
        alCancelar={cerrar}
      >
        <p>
          El agente usará otra vez la versión {anterior.version}. La versión {activa.version},
          activa ahora, queda archivada: puede volver a ella de la misma forma.
        </p>
        <p>{origenAnterior}</p>
        {anterior.autor === 'OPTIMIZADOR' ? (
          <Aviso tono="advertencia" titulo="Esta versión la escribió la IA">
            Se aprobó desde una propuesta y después se retiró. Antes de volver a ella, lea su texto
            en la tabla de versiones y confirme que todavía la quiere.
          </Aviso>
        ) : null}
      </Confirmacion>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Boton
        ref={boton}
        variante="secundario"
        onClick={() => {
          if (
            !puedeSalir(
              `Guarde o descarte los cambios antes de volver a la versión ${anterior.version}.`,
            )
          )
            return;
          alEmpezar();
          setConfirmar(true);
        }}
      >
        Volver a la versión {anterior.version}
      </Boton>
      <span className="text-sm text-neutral-700">
        La activa es la versión {activa.version}; la {anterior.version} es la anterior.
      </span>
    </div>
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

/** Lo que nunca va en un prompt (CLAUDE.md, regla 4, y docs/03). */
const AYUDA_CONTENIDO =
  'No escriba precios, datos de clientes ni claves: los precios salen siempre de la base de datos.';

function EditorNuevo({
  agente,
  inicial,
  alEnsuciar,
  alCrear,
  alCancelar,
}: {
  agente: Agente;
  inicial: string;
  alEnsuciar: (sucio: boolean) => void;
  alCrear: (creada: DetallePrompt) => void;
  alCancelar: () => void;
}) {
  const { pedir } = useSesion();
  const [contenido, setContenido] = useState(inicial);
  const [error, setError] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const { ocupado, ejecutar } = useEnvio();
  const campo = useRef<HTMLDivElement>(null);

  function enfocarCampo() {
    setTimeout(() => campo.current?.querySelector<HTMLElement>('textarea')?.focus(), 0);
  }

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    void ejecutar(async () => {
      setMensaje(null);
      const problema = errorDePrompt(contenido);
      setError(problema);
      if (problema) {
        setMensaje({ texto: problema, tono: 'error' });
        enfocarCampo();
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
          setMensaje({ texto: porCampo['contenido'], tono: 'error' });
          enfocarCampo();
        } else setMensaje(resultadoDeError(falla));
      }
    });
  }

  return (
    <form onSubmit={enviar} noValidate className="flex flex-col gap-3">
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      <div ref={campo}>
        <AreaTexto
          etiqueta="Texto del prompt"
          name="contenido"
          rows={18}
          // El corrector del navegador puede mandar el texto a un servicio externo.
          spellCheck={false}
          value={contenido}
          onChange={(e) => {
            setContenido(e.target.value);
            alEnsuciar(e.target.value !== inicial);
          }}
          error={error}
          ayuda={`${AYUDA_CONTENIDO} ${ayudaLargo(contenido)}`}
        />
      </div>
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
  alEnsuciar,
  alGuardar,
  alBorrar,
  alActivar,
  alDesactualizarse,
  alCopiar,
}: {
  titulo: RefObject<HTMLHeadingElement | null>;
  version: DetallePrompt;
  activa: VersionPrompt | null;
  alEnsuciar: (sucio: boolean) => void;
  alGuardar: (editada: DetallePrompt) => void;
  alBorrar: (borrada: DetallePrompt) => void;
  alActivar: (version: DetallePrompt) => void;
  alDesactualizarse: () => void;
  alCopiar: (texto: string) => void;
}) {
  const { pedir } = useSesion();
  const esBorrador = version.estado === 'BORRADOR';
  const [contenido, setContenido] = useState(version.contenido);
  // El texto que tiene la API; si llega otro (otra pestaña lo guardó), se toma si no hay cambios.
  const [guardado, setGuardado] = useState(version.contenido);
  if (version.contenido !== guardado) {
    setGuardado(version.contenido);
    if (contenido === guardado) setContenido(version.contenido);
  }
  const [error, setError] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const [confirmar, setConfirmar] = useState<'activar' | 'borrar' | null>(null);
  const { ocupado, ejecutar } = useEnvio();
  const botonActivar = useRef<HTMLButtonElement>(null);
  const botonBorrar = useRef<HTMLButtonElement>(null);
  const campo = useRef<HTMLDivElement>(null);
  const cambiado = contenido !== guardado;

  function enfocarCampo() {
    setTimeout(() => campo.current?.querySelector<HTMLElement>('textarea')?.focus(), 0);
  }

  function escribir(texto: string) {
    setContenido(texto);
    alEnsuciar(texto !== guardado);
  }

  function guardar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    void ejecutar(async () => {
      setMensaje(null);
      if (!cambiado) {
        setMensaje({ texto: 'No hay cambios que guardar.', tono: 'info' });
        return;
      }
      const problema = errorDePrompt(contenido);
      setError(problema);
      if (problema) {
        setMensaje({ texto: problema, tono: 'error' });
        enfocarCampo();
        return;
      }
      try {
        const editada = await pedir<DetallePrompt>(`ia/prompts/${segmento(version.id)}`, {
          metodo: 'PATCH',
          cuerpo: { contenido },
        });
        // La API normaliza el texto (espacios, saltos de línea): queda el suyo.
        setContenido(editada.contenido);
        setGuardado(editada.contenido);
        alGuardar(editada);
        setMensaje({ texto: 'Borrador guardado.', tono: 'exito' });
      } catch (falla) {
        const porCampo = erroresPorCampo(falla);
        if (porCampo['contenido']) {
          setError(porCampo['contenido']);
          setMensaje({ texto: porCampo['contenido'], tono: 'error' });
          enfocarCampo();
        } else setMensaje(resultadoDeError(falla));
      }
    });
  }

  function cerrarConfirmacion() {
    const boton = confirmar === 'borrar' ? botonBorrar : botonActivar;
    setConfirmar(null);
    // Si el botón ya no está (la versión cambió de estado), el foco va al título.
    setTimeout(() => (boton.current ?? titulo.current)?.focus(), 0);
  }

  function activar() {
    void ejecutar(async () => {
      setMensaje(null);
      try {
        await pedir(`ia/prompts/${segmento(version.id)}/activar`, {
          metodo: 'POST',
          // La huella del texto que se revisó: si cambió en otra pestaña, la API no lo activa.
          cuerpo: { huella: await huellaDe(guardado) },
          accion: `activar la versión ${version.version} del prompt`,
        });
        setConfirmar(null);
        alActivar(version);
      } catch (falla) {
        setMensaje(resultadoDeError(falla));
        cerrarConfirmacion();
        if (falla instanceof ErrorPanel && (falla.estado === 404 || falla.estado === 409)) {
          alDesactualizarse();
        }
      }
    });
  }

  function borrar() {
    void ejecutar(async () => {
      setMensaje(null);
      try {
        await pedir(`ia/prompts/${segmento(version.id)}`, { metodo: 'DELETE' });
        setConfirmar(null);
        alEnsuciar(false);
        alBorrar(version);
      } catch (falla) {
        setMensaje(resultadoDeError(falla));
        cerrarConfirmacion();
        if (falla instanceof ErrorPanel && (falla.estado === 404 || falla.estado === 409)) {
          alDesactualizarse();
        }
      }
    });
  }

  const puedeActivar = esBorrador || version.estado === 'ARCHIVADA';
  return (
    <>
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      {version.estado === 'PROPUESTA' ? (
        <Aviso tono="info">
          Es una propuesta del optimizador: se aprueba o se rechaza con su medición en{' '}
          <Link href="/ia/propuestas?estado=PENDIENTE" className={ENLACE}>
            las propuestas pendientes
          </Link>
          , no desde aquí. Puede copiarla a un borrador.
        </Aviso>
      ) : null}
      <form onSubmit={guardar} noValidate className="flex flex-col gap-3">
        <div ref={campo}>
          <AreaTexto
            etiqueta="Texto del prompt"
            name="contenido"
            rows={18}
            readOnly={!esBorrador}
            // El corrector del navegador puede mandar el texto a un servicio externo.
            spellCheck={false}
            value={contenido}
            onChange={(e) => escribir(e.target.value)}
            error={error}
            ayuda={
              esBorrador
                ? `${AYUDA_CONTENIDO} ${ayudaLargo(contenido)}${cambiado ? ' Hay cambios sin guardar.' : ''}`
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
            {cambiado ? (
              <Boton
                variante="secundario"
                onClick={() => {
                  setError(null);
                  setMensaje({ texto: 'Cambios descartados.', tono: 'info' });
                  escribir(guardado);
                }}
              >
                Descartar cambios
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
            <Boton id="copiar-a-borrador" variante="secundario" onClick={() => alCopiar(contenido)}>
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
