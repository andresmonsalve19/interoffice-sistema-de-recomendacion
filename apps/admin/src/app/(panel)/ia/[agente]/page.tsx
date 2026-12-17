'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { CampoModelo } from '../../../../componentes/campo-modelo';
import { Dialogo } from '../../../../componentes/dialogo';
import { SeccionIA } from '../../../../componentes/ia';
import { EnlaceRegreso } from '../../../../componentes/regreso';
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
  FOCO,
  RegionMensaje,
  Selector,
} from '../../../../componentes/ui';
import { ErrorPanel, segmento } from '../../../../lib/api';
import { fechaCorta } from '../../../../lib/catalogo';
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
  huellaDe,
  type ListadoClaves,
  type ListadoPrompts,
  MAX_PROMPT,
  NOMBRE_AUTOR,
  NOMBRE_ESTADO,
  NOMBRE_PROVEEDOR,
  type Proveedor,
  PROVEEDORES,
  type ResultadoPrueba,
  SUGERIDO_AGENTE,
  textoEntero,
  textoTemperatura,
  validarAgente,
  type VersionPrompt,
  vistaPrueba,
} from '../../../../lib/ia';
import { useSesion } from '../../../../lib/sesion';
import { useTitulo } from '../../../../lib/titulo';

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };

/** Diseño PanelAgente: Activa en verde, Propuesta en ámbar, Borrador y Archivada en lila. */
const TONO_ESTADO: Record<EstadoPrompt, 'bien' | 'neutro' | 'alerta' | 'apagado'> = {
  ACTIVA: 'bien',
  BORRADOR: 'neutro',
  PROPUESTA: 'alerta',
  ARCHIVADA: 'neutro',
  DESCARTADA: 'apagado',
};

export default function PaginaAgente() {
  const { agente } = useParams<{ agente: string }>();
  const valido = esAgente(agente);
  useTitulo(valido ? AGENTE[agente].nombre : null, 'Inteligencia artificial');
  const [mensaje, setMensaje] = useState<string | null>(null);

  const volver = <EnlaceRegreso href="/ia" destino="Agentes y claves" />;
  if (!valido) {
    return (
      <div className="flex flex-col gap-[18px]">
        {volver}
        <h1 className="text-[28px] leading-tight font-bold text-indigo">Agente no encontrado</h1>
        <p className="text-suave">La dirección no corresponde a un agente de IA.</p>
      </div>
    );
  }
  const { nombre, tarea, apodo } = AGENTE[agente];
  return (
    <div className="flex flex-col gap-[18px]">
      {volver}
      <div>
        <h1 className="text-[28px] leading-tight font-bold text-indigo">
          {nombre}
          {apodo ? (
            <span className="font-sans text-lg font-medium text-suave">
              {' '}
              · {apodo} para el cliente
            </span>
          ) : null}
        </h1>
        <p className="mt-1.5 text-suave">{tarea}</p>
      </div>
      {/* Lo que salió bien, arriba (diseño `.aviso.ok`); los errores, junto a lo que los causó. */}
      <RegionMensaje mensaje={mensaje} tono="exito" />
      <Detalle agente={agente} avisar={setMensaje} />
    </div>
  );
}

function Detalle({ agente, avisar }: { agente: Agente; avisar: (texto: string | null) => void }) {
  const agentes = useConsulta<{ filas: FilaAgente[] }>('ia/agentes');
  const claves = useConsulta<ListadoClaves>('ia/claves');
  const fila = agentes.datos?.filas.find((f) => f.agente === agente) ?? null;
  const conClave = (proveedor: Proveedor) =>
    claves.datos?.activas.some((c) => c.proveedor === proveedor && !c.requiereVolverAGuardar) ??
    true;

  return (
    <div className="flex flex-wrap items-start gap-[18px]">
      <div className="flex min-w-0 flex-[2_1_380px] flex-col gap-[18px]">
        <SeccionIA titulo="Modelo" idTitulo="titulo-modelo">
          {agentes.error ? (
            <ErrorCarga
              mensaje={agentes.error}
              alReintentar={agentes.recargar}
              desactualizado={fila !== null}
            />
          ) : null}
          {fila === null ? (
            agentes.error ? null : (
              <p role="status" className="text-suave">
                Cargando configuración…
              </p>
            )
          ) : (
            <FormularioModelo
              agente={agente}
              fila={fila}
              conClave={conClave}
              avisar={avisar}
              alGuardar={agentes.recargar}
            />
          )}
        </SeccionIA>
        {fila?.config ? <Prueba agente={agente} avisar={avisar} /> : null}
      </div>
      <div className="flex min-w-0 flex-[3_1_480px] flex-col gap-[18px]">
        {/* Activar cambia el prompt activo del agente: la tabla de agentes se vuelve a leer. */}
        <Prompts agente={agente} avisar={avisar} alActivar={agentes.recargar} />
      </div>
    </div>
  );
}

/**
 * Prueba el modelo guardado con un mensaje fijo, sin el prompt ni datos del negocio (tarea 5.1):
 * así se ve si la clave y el nombre del modelo sirven, y si respondió el respaldo. También prueba
 * el modelo económico del presupuesto (5.5) con los ajustes de este agente, antes del tope.
 */
function Prueba({ agente, avisar }: { agente: Agente; avisar: (texto: string | null) => void }) {
  const { pedir } = useSesion();
  const { ocupado, ejecutar } = useEnvio();
  const [resultado, setResultado] = useState<{
    respuesta: ResultadoPrueba;
    economico: boolean;
  } | null>(null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const vista = resultado
    ? vistaPrueba(resultado.respuesta, { economico: resultado.economico })
    : null;

  /** Solo el botón que se pulsó dice «Probando…». */
  const [probando, setProbando] = useState<'principal' | 'economico' | null>(null);

  function probar(economico: boolean) {
    setProbando(economico ? 'economico' : 'principal');
    void ejecutar(async () => {
      avisar(null);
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

  const colorTitulo =
    vista?.tono === 'exito'
      ? 'text-ok'
      : vista?.tono === 'advertencia'
        ? 'text-aviso'
        : 'text-error';
  return (
    <SeccionIA
      titulo="Probar el modelo"
      idTitulo="titulo-probar"
      ayuda="Envía un mensaje corto, sin el prompt ni datos de clientes, al modelo guardado (y a su respaldo si el principal falla). Cuesta unos pocos tokens y queda en el gasto y en la auditoría. «Probar el modelo económico» prueba, sin respaldo, el que la IA usa al llegar al tope."
    >
      <div className="flex flex-wrap gap-2">
        <Boton
          variante="secundario"
          ocupado={ocupado && probando === 'principal'}
          disabled={ocupado && probando !== 'principal'}
          textoOcupado="Probando…"
          onClick={() => probar(false)}
        >
          Probar
        </Boton>
        <Boton
          variante="secundario"
          ocupado={ocupado && probando === 'economico'}
          disabled={ocupado && probando !== 'economico'}
          textoOcupado="Probando…"
          onClick={() => probar(true)}
        >
          Probar el modelo económico
        </Boton>
      </div>
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      <div role="status" aria-atomic="true" className="empty:sr-only">
        {vista ? (
          <div className="flex flex-col gap-1 rounded-[10px] border border-filete bg-arena-hover px-3.5 py-3">
            <b className={colorTitulo}>{vista.titulo}</b>
            {vista.detalle ? (
              <span className="text-[13px] text-suave tabular-nums">{vista.detalle}</span>
            ) : null}
            {vista.notas.map((nota) => (
              <span key={nota} className="text-[13px] text-tinta">
                {nota}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </SeccionIA>
  );
}

function FormularioModelo({
  agente,
  fila,
  conClave,
  avisar,
  alGuardar,
}: {
  agente: Agente;
  fila: FilaAgente;
  /** Si el proveedor tiene una clave que se puede usar: si no, la opción dice «(sin clave)». */
  conClave: (proveedor: Proveedor) => boolean;
  avisar: (texto: string | null) => void;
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
  const opciones = PROVEEDORES.map(
    (p) => [p, conClave(p) ? NOMBRE_PROVEEDOR[p] : `${NOMBRE_PROVEEDOR[p]} (sin clave)`] as const,
  );

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const formulario = evento.currentTarget;
    const enfocar = (campo: string | undefined) => {
      if (campo) formulario.querySelector<HTMLElement>(`[name="${campo}"]`)?.focus();
    };
    void ejecutar(async () => {
      avisar(null);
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
        avisar(`Modelo del ${AGENTE[agente].nombre} guardado.`);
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
    <form onSubmit={enviar} noValidate className="flex flex-col gap-3.5">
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
            <Link href="/ia/claves" className={ENLACE}>
              Claves
            </Link>
            .
          </p>
        </Aviso>
      ) : null}
      <Selector
        etiqueta="Proveedor"
        name="proveedor"
        {...(config === null ? { vacia: 'Elija un proveedor' } : {})}
        opciones={opciones}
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
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <Campo
          etiqueta="Temperatura"
          name="temperatura"
          inputMode="decimal"
          autoComplete="off"
          value={valores.temperatura}
          onChange={(e) => cambiar('temperatura', e.target.value)}
          error={errores['temperatura'] ?? null}
          aria-describedby="ayuda-temperatura"
        />
        <Campo
          etiqueta="Tope de tokens por respuesta"
          name="maxTokens"
          inputMode="numeric"
          autoComplete="off"
          value={valores.maxTokens}
          onChange={(e) => cambiar('maxTokens', e.target.value)}
          error={errores['maxTokens'] ?? null}
        />
      </div>
      <p id="ayuda-temperatura" className="text-[13px] leading-normal text-suave">
        De 0 a 2, con hasta 2 decimales. Más baja, respuestas más previsibles; más alta, más
        variadas.
      </p>
      <fieldset className="mt-1 flex flex-col gap-3.5">
        <legend className="mb-3.5 font-sans text-base font-bold text-tinta">
          Modelo de respaldo
        </legend>
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <Selector
            etiqueta="Proveedor del respaldo"
            name="proveedorRespaldo"
            vacia="Sin respaldo"
            opciones={opciones}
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
            />
          )}
        </div>
        <p className="text-[13px] leading-normal text-suave">
          Si no quiere respaldo, elija «Sin respaldo» en el proveedor.
        </p>
      </fieldset>
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      <div>
        <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
          Guardar
        </Boton>
      </div>
    </form>
  );
}

const AVISO_SIN_GUARDAR =
  'Hay cambios sin guardar en el texto. Guárdelos como borrador nuevo, o descártelos, antes de pasar a otra versión.';

/** Lo que nunca va en un prompt (CLAUDE.md, regla 4, y docs/03). */
const AYUDA_CONTENIDO =
  'No escriba precios, datos de clientes ni claves: los precios salen siempre de la base de datos.';

function ayudaLargo(texto: string): string {
  return `${texto.trim().length.toLocaleString('es-CO')} de ${MAX_PROMPT.toLocaleString('es-CO')} caracteres.`;
}

/**
 * El prompt del agente (diseño PanelAgente): la versión en pantalla, con su texto editable, y la
 * tabla de versiones. Lo escrito se guarda como un borrador nuevo; un borrador también se puede
 * guardar en su lugar o borrar. Activar pide confirmar la identidad.
 */
function Prompts({
  agente,
  avisar,
  alActivar,
}: {
  agente: Agente;
  avisar: (texto: string | null) => void;
  alActivar: () => void;
}) {
  const { pedir } = useSesion();
  const versiones = useConsulta<ListadoPrompts>(`ia/prompts?agente=${encodeURIComponent(agente)}`);
  const filas = versiones.datos?.filas ?? null;
  const activa = versiones.datos?.activa ?? null;
  const [elegida, setElegida] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const [confirmar, setConfirmar] = useState<'activar' | 'borrar' | null>(null);
  const { ocupado, ejecutar } = useEnvio();
  const titulo = useRef<HTMLHeadingElement>(null);

  // Sin elección, se muestra la activa (o la más reciente).
  const idVista = elegida ?? activa?.id ?? filas?.[0]?.id ?? null;
  const detalle = useConsulta<DetallePrompt>(idVista ? `ia/prompts/${segmento(idVista)}` : null);
  const version = detalle.datos !== null && detalle.datos.id === idVista ? detalle.datos : null;
  const guardado = version?.contenido ?? '';

  // El texto en pantalla. Al cambiar de versión (o si otra pestaña guardó otro texto y aquí no
  // se había escrito nada), toma el de la API.
  const [contenido, setContenido] = useState('');
  const [base, setBase] = useState<{ id: string | null; texto: string }>({ id: null, texto: '' });
  const idBase = version?.id ?? (filas !== null && filas.length === 0 ? 'nuevo' : null);
  if (idBase !== null && (base.id !== idBase || base.texto !== guardado)) {
    if (base.id !== idBase || contenido === base.texto) setContenido(guardado);
    setBase({ id: idBase, texto: guardado });
  }
  const sucio = contenido !== guardado;
  const [error, setError] = useState<string | null>(null);

  // Cerrar la pestaña o recargar con texto sin guardar: el navegador pregunta antes.
  useEffect(() => {
    if (!sucio) return;
    const avisarAlSalir = (evento: BeforeUnloadEvent) => evento.preventDefault();
    window.addEventListener('beforeunload', avisarAlSalir);
    return () => window.removeEventListener('beforeunload', avisarAlSalir);
  }, [sucio]);

  function enfocarTitulo() {
    setTimeout(() => titulo.current?.focus(), 0);
  }

  function enfocarCampo() {
    setTimeout(() => document.querySelector<HTMLElement>('textarea[name="contenido"]')?.focus(), 0);
  }

  function elegir(id: string) {
    if (id === idVista) return;
    if (sucio) {
      setMensaje({ texto: AVISO_SIN_GUARDAR, tono: 'error' });
      return;
    }
    avisar(null);
    setMensaje(null);
    setError(null);
    setElegida(id);
    enfocarTitulo();
  }

  /** Revisa el texto antes de enviarlo; si no sirve, lo marca y enfoca el campo. */
  function textoValido(): boolean {
    const problema = errorDePrompt(contenido);
    setError(problema);
    if (problema) {
      setMensaje({ texto: problema, tono: 'error' });
      enfocarCampo();
    }
    return problema === null;
  }

  function errorDeTexto(falla: unknown) {
    const porCampo = erroresPorCampo(falla);
    if (porCampo['contenido']) {
      setError(porCampo['contenido']);
      setMensaje({ texto: porCampo['contenido'], tono: 'error' });
      enfocarCampo();
    } else setMensaje(resultadoDeError(falla));
  }

  function recargarTodo() {
    versiones.recargar();
    detalle.recargar();
  }

  function guardarNuevo() {
    void ejecutar(async () => {
      avisar(null);
      setMensaje(null);
      if (!textoValido()) return;
      try {
        const creada = await pedir<DetallePrompt>('ia/prompts', {
          metodo: 'POST',
          cuerpo: { agente, contenido },
        });
        setElegida(creada.id);
        detalle.actualizar(() => creada);
        versiones.recargar();
        avisar(`Borrador guardado: es la versión ${creada.version}.`);
        // La vista pasa a la versión nueva y se vuelve a leer: el foco va a su título.
        enfocarTitulo();
      } catch (falla) {
        errorDeTexto(falla);
      }
    });
  }

  function guardarBorrador(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (!version || version.estado !== 'BORRADOR') return;
    void ejecutar(async () => {
      avisar(null);
      setMensaje(null);
      if (!sucio) {
        setMensaje({ texto: 'No hay cambios que guardar.', tono: 'info' });
        return;
      }
      if (!textoValido()) return;
      try {
        const editada = await pedir<DetallePrompt>(`ia/prompts/${segmento(version.id)}`, {
          metodo: 'PATCH',
          cuerpo: { contenido },
        });
        // La API normaliza el texto (espacios, saltos de línea): queda el suyo.
        setContenido(editada.contenido);
        detalle.actualizar(() => editada);
        avisar(`Borrador versión ${editada.version} guardado.`);
      } catch (falla) {
        errorDeTexto(falla);
      }
    });
  }

  function activar() {
    if (!version) return;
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
        alActivar();
        recargarTodo();
        avisar(
          activa && activa.id !== version.id
            ? `La versión ${version.version} quedó activa; la ${activa.version} quedó archivada.`
            : `La versión ${version.version} quedó activa.`,
        );
        // «Activar esta versión» desaparece: el foco va al título de la versión.
        enfocarTitulo();
      } catch (falla) {
        setConfirmar(null);
        setMensaje(resultadoDeError(falla));
        if (falla instanceof ErrorPanel && (falla.estado === 404 || falla.estado === 409)) {
          recargarTodo();
        }
      }
    });
  }

  function borrar() {
    if (!version) return;
    void ejecutar(async () => {
      setMensaje(null);
      try {
        await pedir(`ia/prompts/${segmento(version.id)}`, { metodo: 'DELETE' });
        setConfirmar(null);
        // Fuera de la lista ya, para no pedir una versión que no existe.
        versiones.actualizar((d) => ({ ...d, filas: d.filas.filter((f) => f.id !== version.id) }));
        setElegida(null);
        versiones.recargar();
        avisar(`Borrador versión ${version.version} borrado.`);
        enfocarTitulo();
      } catch (falla) {
        setConfirmar(null);
        setMensaje(resultadoDeError(falla));
        if (falla instanceof ErrorPanel && (falla.estado === 404 || falla.estado === 409)) {
          recargarTodo();
        }
      }
    });
  }

  const esBorrador = version?.estado === 'BORRADOR';
  const puedeActivar = esBorrador || version?.estado === 'ARCHIVADA';
  const sinVersiones = filas !== null && filas.length === 0;
  let encabezado: ReactNode = 'Prompt';
  if (version) encabezado = `Prompt · versión ${version.version}`;
  else if (sinVersiones) encabezado = 'Prompt · primera versión';

  return (
    <>
      <section
        aria-labelledby="titulo-prompt"
        className="flex min-w-0 flex-col gap-3.5 rounded-tarjeta border border-filete bg-white p-4 sm:px-[22px] sm:py-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* El título no se desmonta mientras carga: el foco que se le da no se pierde. */}
          <h2
            id="titulo-prompt"
            ref={titulo}
            tabIndex={-1}
            className={`rounded-sm text-[19px] leading-snug font-bold text-tinta ${FOCO}`}
          >
            {encabezado}
          </h2>
          {version ? (
            <Etiqueta tono={TONO_ESTADO[version.estado]}>{NOMBRE_ESTADO[version.estado]}</Etiqueta>
          ) : null}
        </div>
        {versiones.error ? (
          <ErrorCarga
            mensaje={versiones.error}
            alReintentar={versiones.recargar}
            desactualizado={filas !== null}
          />
        ) : null}
        {detalle.error ? (
          <ErrorCarga mensaje={detalle.error} alReintentar={detalle.recargar} />
        ) : null}
        {version?.estado === 'PROPUESTA' ? (
          <Aviso tono="info">
            Es una propuesta del optimizador: se aprueba o se rechaza con su medición en{' '}
            <Link href="/ia/propuestas?estado=PENDIENTE" className={ENLACE}>
              las propuestas pendientes
            </Link>
            , no desde aquí. Puede guardar su texto como borrador nuevo.
          </Aviso>
        ) : null}
        {sinVersiones ? (
          <p className="text-sm text-tinta">
            Este agente aún no tiene prompt. Escriba el primero y guárdelo como borrador.
          </p>
        ) : null}
        {version || sinVersiones ? (
          <form onSubmit={guardarBorrador} noValidate className="flex flex-col gap-3.5">
            <AreaTexto
              etiqueta="Texto del prompt"
              name="contenido"
              codigo
              rows={12}
              // El corrector del navegador puede mandar el texto a un servicio externo.
              spellCheck={false}
              value={contenido}
              onChange={(e) => {
                setContenido(e.target.value);
                setError(null);
              }}
              error={error}
              ayuda={`${AYUDA_CONTENIDO} ${ayudaLargo(contenido)}${
                sucio
                  ? esBorrador
                    ? ' Hay cambios sin guardar.'
                    : ' Hay cambios sin guardar: se guardan como borrador nuevo.'
                  : ''
              }`}
            />
            <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
            <div className="flex flex-wrap gap-2">
              {puedeActivar ? (
                <Boton
                  onClick={() => {
                    if (sucio) {
                      setMensaje({
                        texto:
                          'El texto cambió: guárdelo antes de activar, o descarte los cambios para activar la versión como está.',
                        tono: 'error',
                      });
                      return;
                    }
                    avisar(null);
                    setMensaje(null);
                    setConfirmar('activar');
                  }}
                >
                  Activar esta versión
                </Boton>
              ) : null}
              {esBorrador ? (
                <Boton
                  type="submit"
                  variante="secundario"
                  ocupado={ocupado}
                  textoOcupado="Guardando…"
                >
                  Guardar borrador
                </Boton>
              ) : null}
              <Boton
                variante="secundario"
                ocupado={ocupado}
                textoOcupado="Guardando…"
                onClick={guardarNuevo}
              >
                Guardar como borrador nuevo
              </Boton>
              {sucio && !sinVersiones ? (
                <Boton
                  variante="suave"
                  onClick={() => {
                    setError(null);
                    setContenido(guardado);
                    setMensaje({ texto: 'Cambios descartados.', tono: 'info' });
                  }}
                >
                  Descartar cambios
                </Boton>
              ) : null}
              {esBorrador ? (
                <Boton
                  variante="suave"
                  onClick={() => {
                    avisar(null);
                    setMensaje(null);
                    setConfirmar('borrar');
                  }}
                >
                  Borrar borrador
                </Boton>
              ) : null}
            </div>
            <p className="text-[13px] leading-normal text-suave">
              Activar una versión pide confirmar su identidad. La anterior queda archivada y se
              puede volver a ella.
            </p>
          </form>
        ) : versiones.error || detalle.error ? null : (
          <p role="status" className="text-suave">
            Cargando el prompt…
          </p>
        )}
      </section>

      <SeccionIA titulo="Versiones del prompt" idTitulo="titulo-versiones">
        {filas === null ? null : filas.length === 0 ? (
          <p className="text-sm text-suave">Aún no hay versiones.</p>
        ) : (
          <TablaVersiones
            filas={filas}
            vista={idVista}
            ocupada={versiones.cargando}
            alElegir={elegir}
          />
        )}
      </SeccionIA>

      {version ? (
        <>
          <Dialogo
            abierto={confirmar === 'activar'}
            tamano="chico"
            icono="escudo"
            titulo={`¿Activar la versión ${version.version}?`}
            descripcion={textoActivar(version, activa)}
            alCerrar={() => setConfirmar(null)}
            ocupado={ocupado}
            pie={
              <>
                <Boton variante="secundario" onClick={() => setConfirmar(null)}>
                  Cancelar
                </Boton>
                <Boton ocupado={ocupado} textoOcupado="Activando…" onClick={activar}>
                  Activar
                </Boton>
              </>
            }
          />
          <Dialogo
            abierto={confirmar === 'borrar'}
            tamano="chico"
            icono="alerta"
            peligro
            titulo={`¿Borrar el borrador versión ${version.version}?`}
            descripcion="El texto de este borrador se pierde."
            alCerrar={() => setConfirmar(null)}
            ocupado={ocupado}
            pie={
              <>
                <Boton variante="secundario" onClick={() => setConfirmar(null)}>
                  Cancelar
                </Boton>
                <Boton
                  variante="peligro"
                  ocupado={ocupado}
                  textoOcupado="Borrando…"
                  onClick={borrar}
                >
                  Borrar
                </Boton>
              </>
            }
          />
        </>
      ) : null}
    </>
  );
}

/** Lo que pasa al activar, en una o dos frases, para el diálogo de confirmación. */
function textoActivar(version: VersionPrompt, activa: VersionPrompt | null): string {
  const partes = ['El agente usará esta versión desde el próximo mensaje.'];
  if (activa && activa.id !== version.id) {
    partes.push(
      `La versión ${activa.version}, activa ahora, queda archivada y se puede volver a ella.`,
    );
  }
  if (version.estado === 'ARCHIVADA' && version.autor === 'OPTIMIZADOR') {
    partes.push(
      'Esta versión la escribió la IA: se aprobó desde una propuesta y después se retiró. Lea su texto antes de volver a ella.',
    );
  }
  return partes.join(' ');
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
    <Tabla titulo="Versiones del prompt" ocupada={ocupada} anchoMinimo={520}>
      <Encabezado>
        <th scope="col" className={`${TH} w-[18%]`}>
          Versión
        </th>
        <th scope="col" className={`${TH} w-[20%]`}>
          Estado
        </th>
        <th scope="col" className={`${TH} w-[34%]`}>
          Autor
        </th>
        <th scope="col" className={`${TH} w-[28%]`}>
          Creada
        </th>
      </Encabezado>
      <tbody>
        {filas.map((fila) => {
          const enPantalla = fila.id === vista;
          return (
            <tr key={fila.id} className={FILA}>
              <th scope="row" className={`${TD} text-left whitespace-nowrap`}>
                <button
                  type="button"
                  aria-current={enPantalla ? 'true' : undefined}
                  onClick={() => alElegir(fila.id)}
                  className={`inline-flex min-h-11 items-center rounded-sm font-bold text-indigo underline underline-offset-3 ${FOCO}`}
                >
                  Versión {fila.version}
                </button>
                {enPantalla ? <span className="text-suave"> · en pantalla</span> : null}
              </th>
              <td className={TD}>
                <Etiqueta tono={TONO_ESTADO[fila.estado]}>{NOMBRE_ESTADO[fila.estado]}</Etiqueta>
              </td>
              <td className={TD}>{NOMBRE_AUTOR[fila.autor]}</td>
              <td className={`${TD} tabular-nums`}>{fechaCorta(fila.createdAt)}</td>
            </tr>
          );
        })}
      </tbody>
    </Tabla>
  );
}
