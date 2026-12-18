'use client';

import Link from 'next/link';
import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from 'react';
import { Dialogo } from '../../../../componentes/dialogo';
import { ENLACE, Etiqueta } from '../../../../componentes/tabla';
import { AreaTexto, AYUDA, Aviso, Boton, Campo, RegionMensaje } from '../../../../componentes/ui';
import { ErrorPanel, segmento } from '../../../../lib/api';
import { fechaHora } from '../../../../lib/catalogo';
import {
  GUIAS,
  type ProblemaConexion,
  problemaRapido,
  textoDelError,
} from '../../../../lib/conexion-costos';
import { useEnvio } from '../../../../lib/datos';
import { resultadoDeError } from '../../../../lib/errores';
import type { GastoProveedores } from '../../../../lib/gasto';
import { NOMBRE_PROVEEDOR, type Proveedor, PROVEEDORES } from '../../../../lib/ia';
import { useSesion } from '../../../../lib/sesion';

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };
type EstadoProveedor = GastoProveedores['proveedores'][number];

/** Mientras hay una lectura pedida, la tabla se refresca cada tanto para mostrarla al llegar. */
const REFRESCO_PEDIDO_MS = 20_000;
/** Tras esto deja de refrescar solo y lo dice (el lector puede estar caído). */
const TOPE_REFRESCO_MS = 10 * 60_000;
/** El archivo .json de una cuenta de servicio mide unos 2,4 KB. */
const MAX_ARCHIVO = 12_000;

const conectado = (e: EstadoProveedor | null) => (e?.conexion ?? null) !== null;
/** Una lectura en curso que el lector todavía puede atender. */
const leyendo = (e: EstadoProveedor | null) =>
  conectado(e) && (e?.pedidoAt ?? null) !== null && e?.pedidoAtrasado !== true;

/**
 * Conectar la lectura del gasto real de cada proveedor (ADR-047): la guía paso a paso y el campo
 * para pegar la clave. La clave se cifra en el servidor para el lector del gasto; aquí solo se
 * ven sus últimos 4.
 */
export function ConexionesCosto({
  datos,
  recargar,
}: {
  datos: GastoProveedores;
  recargar: () => void;
}) {
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  // Los diálogos quedan montados: al cerrarse, el navegador devuelve el foco al botón que los abrió.
  const [abierto, setAbierto] = useState<'conectar' | 'desconectar' | null>(null);
  const [proveedor, setProveedor] = useState<Proveedor>(PROVEEDORES[0]);
  const enfocarAlRecargar = useRef<Proveedor | null>(null);
  const estadoDe = (de: Proveedor) => datos.proveedores.find((p) => p.proveedor === de) ?? null;
  const pendientes = PROVEEDORES.filter((p) => leyendo(estadoDe(p)));
  const hayPendientes = pendientes.length > 0;

  // Refresco mientras se lee: solo con la pestaña a la vista y hasta un tope.
  useEffect(() => {
    if (!hayPendientes) return;
    const inicio = Date.now();
    const reloj = setInterval(() => {
      if (Date.now() - inicio > TOPE_REFRESCO_MS) {
        clearInterval(reloj);
        setMensaje({
          texto:
            'La lectura está tardando más de lo normal. Vuelva a revisar más tarde; si sigue igual, avise a soporte técnico.',
          tono: 'info',
        });
        return;
      }
      if (!document.hidden) recargar();
    }, REFRESCO_PEDIDO_MS);
    return () => clearInterval(reloj);
  }, [hayPendientes, recargar]);

  // Cuando termina una lectura que se estaba esperando, se anuncia una vez (se ajusta durante el
  // render, como recomienda React, en vez de en un efecto).
  const clavePendientes = pendientes.join(',');
  const [pendientesAntes, setPendientesAntes] = useState(clavePendientes);
  if (pendientesAntes !== clavePendientes) {
    setPendientesAntes(clavePendientes);
    const de = PROVEEDORES.find(
      (p) => pendientesAntes.split(',').includes(p) && !pendientes.includes(p),
    );
    const estado = de ? estadoDe(de) : null;
    if (de && estado?.conexion) {
      const nombre = NOMBRE_PROVEEDOR[de];
      setMensaje(
        estado.error
          ? {
              texto: `Falló la lectura de ${nombre}: ${textoDelError(estado.error.tipo)}`,
              tono: 'error',
            }
          : { texto: `Ya se leyó lo que cobró ${nombre}.`, tono: 'exito' },
      );
    }
  }

  // Tras desconectar, su botón desaparece: el foco pasa a «Conectar» de ese proveedor.
  useEffect(() => {
    const de = enfocarAlRecargar.current;
    if (!de || estadoDe(de)?.conexion) return;
    enfocarAlRecargar.current = null;
    document.querySelector<HTMLElement>(`[data-conectar="${de}"]`)?.focus();
  });

  function abrir(accion: 'conectar' | 'desconectar', de: Proveedor) {
    setMensaje(null);
    setProveedor(de);
    setAbierto(accion);
  }

  /** El mensaje se escribe después de cerrar el diálogo: con la página inerte no se anuncia. */
  function alTerminar(texto: string) {
    setAbierto(null);
    requestAnimationFrame(() => setMensaje({ texto, tono: 'exito' }));
    recargar();
  }

  return (
    <div className="mt-6 flex flex-col gap-3.5 border-t border-filete pt-5">
      <h3 id="titulo-conectar-proveedores" className="font-sans text-[17px] font-bold text-tinta">
        Conectar los proveedores
      </h3>
      <p className={AYUDA}>
        Con una clave de administrador de cada proveedor, el sistema lee lo que cobró: cada 6 horas
        o cuando usted presione «Leer ahora». Los proveedores lo reportan por día y con unas horas
        de retraso. Lo «Calculado» sí se ve al momento, con cada mensaje, si el modelo tiene su
        precio en la pestaña{' '}
        <Link href="/ia/precios" className={ENLACE}>
          Precios
        </Link>
        .
      </p>
      {!datos.puedeConectar ? (
        <Aviso tono="advertencia" titulo="Todavía no se puede conectar">
          Esta función queda lista cuando se instale la versión nueva del sistema. Si ya se instaló
          y sigue viendo este aviso, avísele a soporte técnico.
        </Aviso>
      ) : null}
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />
      <ul
        role="list"
        aria-labelledby="titulo-conectar-proveedores"
        className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-3.5"
      >
        {PROVEEDORES.map((p) => (
          <TarjetaConexion
            key={p}
            proveedor={p}
            estado={estadoDe(p)}
            puedeConectar={datos.puedeConectar}
            alConectar={() => abrir('conectar', p)}
            alDesconectar={() => abrir('desconectar', p)}
            alPedir={(m) => {
              setMensaje(m);
              recargar();
            }}
          />
        ))}
      </ul>
      <p className={AYUDA}>
        ¿Otra IA? Hoy se pueden conectar OpenAI, Anthropic y Google. Para otro proveedor hay que
        agregar su lector en el sistema (un cambio de programación); después aparece aquí con su
        propia guía.
      </p>
      <Conectar
        abierto={abierto === 'conectar'}
        proveedor={proveedor}
        estado={estadoDe(proveedor)}
        alCerrar={() => setAbierto(null)}
        alConectar={alTerminar}
      />
      <Desconectar
        abierto={abierto === 'desconectar'}
        proveedor={proveedor}
        estado={estadoDe(proveedor)}
        alCerrar={() => setAbierto(null)}
        alDesconectar={(texto) => {
          enfocarAlRecargar.current = proveedor;
          alTerminar(texto);
        }}
        alFallar={(falla) => {
          setAbierto(null);
          requestAnimationFrame(() => setMensaje(resultadoDeError(falla)));
          if (falla instanceof ErrorPanel && falla.estado === 404) {
            enfocarAlRecargar.current = proveedor;
            recargar();
          }
        }}
      />
    </div>
  );
}

function TarjetaConexion({
  proveedor,
  estado,
  puedeConectar,
  alConectar,
  alDesconectar,
  alPedir,
}: {
  proveedor: Proveedor;
  estado: EstadoProveedor | null;
  puedeConectar: boolean;
  alConectar: () => void;
  alDesconectar: () => void;
  alPedir: (mensaje: Mensaje) => void;
}) {
  const { pedir } = useSesion();
  // Uno por tarjeta: pedir la lectura de un proveedor no ocupa los botones de los demás.
  const { ocupado, ejecutar } = useEnvio();
  const nombre = NOMBRE_PROVEEDOR[proveedor];
  const idTitulo = `conexion-${proveedor.toLowerCase()}`;
  const conexion = estado?.conexion ?? null;
  const enCurso = leyendo(estado);
  const error = conexion && !enCurso ? (estado?.error ?? null) : null;

  function leerAhora() {
    void ejecutar(async () => {
      try {
        await pedir(`ia/gasto/proveedores/${segmento(proveedor)}/leer`, { metodo: 'POST' });
        alPedir({
          texto: `Se pidió la lectura de ${nombre}. Tarda uno o dos minutos; la tabla de arriba se actualiza sola.`,
          tono: 'info',
        });
      } catch (falla) {
        alPedir(resultadoDeError(falla));
      }
    });
  }

  return (
    <li
      aria-labelledby={idTitulo}
      className="flex flex-col gap-2.5 rounded-xl border border-filete p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <h4 id={idTitulo} className="font-sans text-[16px] font-bold text-tinta">
          {nombre}
        </h4>
        {!conexion ? (
          <Etiqueta tono="apagado">Sin conectar</Etiqueta>
        ) : enCurso ? (
          <Etiqueta>Leyendo…</Etiqueta>
        ) : estado?.pedidoAtrasado ? (
          <Etiqueta tono="alerta">Sin respuesta</Etiqueta>
        ) : error ? (
          <Etiqueta tono="error">Falló</Etiqueta>
        ) : estado?.leido ? (
          <Etiqueta tono="bien">Conectado</Etiqueta>
        ) : (
          <Etiqueta>Sin leer aún</Etiqueta>
        )}
      </div>
      <p className="text-[13px] leading-normal text-suave">
        {!conexion ? (
          `Para ver lo que cobra ${nombre}, conéctelo con su clave de administrador.`
        ) : (
          <>
            {proveedor === 'GOOGLE'
              ? 'Cuenta de servicio que termina en '
              : 'Clave que termina en '}
            <span className="font-mono">…{conexion.ultimos4}</span>
            {/* Una fecha por línea: «p. m.» ya termina en punto. */}
            <span className="block">Guardada el {fechaHora(conexion.actualizadoAt)}</span>
            {estado?.leidoAt ? (
              <span className="block">Última lectura: {fechaHora(estado.leidoAt)}</span>
            ) : null}
          </>
        )}
      </p>
      {conexion && estado?.pedidoAtrasado ? (
        <p className="text-[13px] leading-normal font-semibold text-aviso-texto">
          El lector del gasto no respondió. Puede pedir la lectura otra vez; si sigue igual, avise a
          soporte técnico.
        </p>
      ) : error ? (
        <p className="text-[13px] leading-normal font-semibold text-error-texto">
          {textoDelError(error.tipo)}
        </p>
      ) : null}
      <div className="mt-auto flex flex-wrap gap-2">
        <Boton
          variante={conexion ? 'secundario' : 'principal'}
          tamano="chico"
          data-conectar={proveedor}
          disabled={!puedeConectar}
          onClick={alConectar}
        >
          {conexion ? 'Cambiar clave' : 'Conectar'}
          <span className="sr-only"> de {nombre}</span>
        </Boton>
        {conexion ? (
          <>
            {/* Sin `disabled`: un botón deshabilitado pierde el foco (WCAG 2.4.3). */}
            <Boton
              variante="secundario"
              tamano="chico"
              ocupado={ocupado || enCurso}
              textoOcupado="Leyendo…"
              onClick={leerAhora}
            >
              Leer ahora<span className="sr-only"> {nombre}</span>
            </Boton>
            <Boton variante="suave" tamano="chico" onClick={alDesconectar}>
              Desconectar<span className="sr-only"> {nombre}</span>
            </Boton>
          </>
        ) : null}
      </div>
    </li>
  );
}

/** La guía paso a paso y el campo para pegar la clave. La identidad se confirma al enviar. */
function Conectar({
  abierto,
  proveedor,
  estado,
  alCerrar,
  alConectar,
}: {
  abierto: boolean;
  proveedor: Proveedor;
  estado: EstadoProveedor | null;
  alCerrar: () => void;
  alConectar: (texto: string) => void;
}) {
  const { pedir } = useSesion();
  const nombre = NOMBRE_PROVEEDOR[proveedor];
  const guia = GUIAS[proveedor];
  const conexion = estado?.conexion ?? null;
  const [texto, setTexto] = useState('');
  // Sin tocarla, la tabla de Google que ya estaba (no es secreta).
  const [tablaEditada, setTablaEditada] = useState<string | null>(null);
  const tabla = tablaEditada ?? conexion?.tabla ?? '';
  const [errores, setErrores] = useState<{ credencial?: string; tabla?: string }>({});
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const [archivo, setArchivo] = useState<string | null>(null);
  const { ocupado, ejecutar } = useEnvio();
  const formulario = useRef<HTMLDivElement>(null);

  /** La clave no se queda en la memoria de la página más de lo necesario. */
  function cerrar() {
    setTexto('');
    setTablaEditada(null);
    setArchivo(null);
    setErrores({});
    setMensaje(null);
    alCerrar();
  }

  function avisar(problema: ProblemaConexion) {
    setErrores({ [problema.campo]: problema.texto });
    setMensaje({ texto: `Revise lo que escribió: ${problema.texto}`, tono: 'error' });
    requestAnimationFrame(() =>
      formulario.current?.querySelector<HTMLElement>(`[name="${problema.campo}"]`)?.focus(),
    );
  }

  function elegirArchivo(evento: ChangeEvent<HTMLInputElement>) {
    const elegido = evento.target.files?.[0];
    evento.target.value = '';
    if (!elegido) return;
    if (elegido.size > MAX_ARCHIVO) {
      avisar({ campo: 'credencial', texto: 'Ese archivo es demasiado grande para ser la clave.' });
      return;
    }
    void elegido.text().then((contenido) => {
      setTexto(contenido);
      setArchivo(elegido.name);
      setErrores({});
    });
  }

  function conectar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    void ejecutar(async () => {
      setMensaje(null);
      const problema = problemaRapido(proveedor, texto, tabla, conexion !== null);
      if (problema) {
        avisar(problema);
        return;
      }
      setErrores({});
      try {
        const r = await pedir<{ ultimos4: string }>(
          `ia/gasto/proveedores/${segmento(proveedor)}/conexion`,
          {
            metodo: 'PUT',
            cuerpo: { texto: texto.trim(), tabla: guia.conTabla ? tabla.trim() : null },
            accion: `conectar el gasto real de ${nombre}`,
          },
        );
        setTexto('');
        setTablaEditada(null);
        setArchivo(null);
        alConectar(
          `${nombre} quedó conectado (termina en …${r.ultimos4}). La primera lectura llega en uno o dos minutos.`,
        );
      } catch (falla) {
        if (falla instanceof ErrorPanel && falla.estado === 400) {
          const deLaTabla = guia.conTabla && /tabla/i.test(falla.message);
          avisar({ campo: deLaTabla ? 'tabla' : 'credencial', texto: falla.message });
        } else {
          setMensaje(resultadoDeError(falla));
        }
      }
    });
  }

  const titulo = conexion ? `Cambiar la clave de ${nombre}` : `Conectar el gasto real de ${nombre}`;
  const descripcion = conexion
    ? `Siga la guía para crear una clave nueva. La que termina en …${conexion.ultimos4} se reemplaza: revóquela después en la consola de ${nombre}.`
    : guia.conTabla
      ? 'Siga estos pasos una sola vez. El archivo se guarda cifrado y después solo se ven los últimos 4 caracteres de la cuenta.'
      : 'Siga estos pasos una sola vez. La clave se guarda cifrada y después solo se ven sus últimos 4 caracteres.';

  return (
    <Dialogo
      abierto={abierto}
      tamano="ancho"
      icono="llave"
      enfocarTitulo
      titulo={titulo}
      descripcion={descripcion}
      alCerrar={cerrar}
      alEnviar={conectar}
      ocupado={ocupado}
      pie={
        <>
          <Boton variante="secundario" onClick={cerrar}>
            Cancelar
          </Boton>
          <Boton type="submit" ocupado={ocupado} textoOcupado="Conectando…">
            Conectar
          </Boton>
        </>
      }
    >
      <ol role="list" className="m-0 flex list-none flex-col gap-3 p-0 [overflow-wrap:anywhere]">
        {guia.pasos.map((paso, i) => (
          <li key={i} className="flex gap-3 text-[15px] leading-normal text-tinta">
            <span
              aria-hidden="true"
              className="flex size-7 shrink-0 items-center justify-center rounded-full bg-lila text-[13px] font-bold text-indigo"
            >
              {i + 1}
            </span>
            <span className="pt-0.5">
              <span className="sr-only">Paso {i + 1}: </span>
              {paso.texto}
              {paso.enlace ? (
                <>
                  {' '}
                  <a
                    href={paso.enlace.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={ENLACE}
                  >
                    {paso.enlace.texto}
                    <span aria-hidden="true"> ↗</span>
                    <span className="sr-only"> (se abre en otra pestaña)</span>
                  </a>
                </>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
      <Aviso tono="info">{guia.nota}</Aviso>
      {/* Los nombres de las tablas son una sola palabra larga: que se partan en el celular. */}
      <div ref={formulario} className="flex flex-col gap-4 [overflow-wrap:anywhere]">
        {guia.conTabla ? (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <label
                className={`inline-flex min-h-11 cursor-pointer items-center rounded-boton border-[1.5px] border-indigo bg-white px-[18px] text-[15px] font-semibold text-indigo hover:bg-lila has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accion-osc`}
              >
                Elegir el archivo .json
                <input
                  type="file"
                  accept=".json,application/json"
                  className="sr-only"
                  onChange={elegirArchivo}
                />
              </label>
              <span className="text-[13px] text-suave" aria-live="polite">
                {archivo ? `Elegido: ${archivo}` : 'Ningún archivo elegido.'}
              </span>
            </div>
            <AreaTexto
              etiqueta={guia.etiquetaCampo}
              name="credencial"
              rows={4}
              codigo
              autoComplete="off"
              spellCheck={false}
              value={texto}
              onChange={(e) => {
                setTexto(e.target.value);
                setArchivo(null);
              }}
              error={errores.credencial ?? null}
              ayuda={
                conexion
                  ? `${guia.ayudaCampo} Déjelo vacío para conservar la cuenta guardada y cambiar solo la tabla.`
                  : guia.ayudaCampo
              }
            />
            <Campo
              etiqueta="Nombre de la tabla en BigQuery"
              name="tabla"
              autoComplete="off"
              spellCheck={false}
              value={tabla}
              onChange={(e) => setTablaEditada(e.target.value)}
              error={errores.tabla ?? null}
              ayuda="Por ejemplo: mi-proyecto.facturacion.gcp_billing_export_v1_01A2B3_C4D5E6_F7G8H9"
            />
          </>
        ) : (
          <Campo
            etiqueta={guia.etiquetaCampo}
            name="credencial"
            // Con puntos y sin ser «password»: el gestor de contraseñas no ofrece guardarla. Si el
            // navegador no sabe enmascarar, queda como contraseña de un solo uso.
            type={enmascarable() ? 'text' : 'password'}
            enmascarado
            autoComplete={enmascarable() ? 'off' : 'one-time-code'}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            data-1p-ignore=""
            data-lpignore="true"
            data-bwignore=""
            data-form-type="other"
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            error={errores.credencial ?? null}
            ayuda={guia.ayudaCampo}
          />
        )}
      </div>
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
    </Dialogo>
  );
}

function Desconectar({
  abierto,
  proveedor,
  estado,
  alCerrar,
  alDesconectar,
  alFallar,
}: {
  abierto: boolean;
  proveedor: Proveedor;
  estado: EstadoProveedor | null;
  alCerrar: () => void;
  alDesconectar: (texto: string) => void;
  alFallar: (falla: unknown) => void;
}) {
  const { pedir } = useSesion();
  const nombre = NOMBRE_PROVEEDOR[proveedor];
  const { ocupado, ejecutar } = useEnvio();

  function desconectar() {
    void ejecutar(async () => {
      try {
        await pedir(`ia/gasto/proveedores/${segmento(proveedor)}/conexion`, {
          metodo: 'DELETE',
          accion: `desconectar el gasto real de ${nombre}`,
        });
        alDesconectar(
          `${nombre} quedó desconectado. Revoque también la clave en la consola de ${nombre}.`,
        );
      } catch (falla) {
        alFallar(falla);
      }
    });
  }

  return (
    <Dialogo
      abierto={abierto}
      tamano="chico"
      icono="alerta"
      peligro
      titulo={`¿Desconectar ${nombre}?`}
      descripcion={
        estado?.conexion
          ? `Se borra la clave que termina en …${estado.conexion.ultimos4} y no se vuelve a leer lo que cobra ${nombre}. Lo ya leído se queda. Revoque también la clave en la consola de ${nombre}.`
          : null
      }
      alCerrar={alCerrar}
      ocupado={ocupado}
      pie={
        <>
          <Boton variante="secundario" onClick={alCerrar}>
            Cancelar
          </Boton>
          <Boton
            variante="peligro"
            ocupado={ocupado}
            textoOcupado="Desconectando…"
            onClick={desconectar}
          >
            Desconectar
          </Boton>
        </>
      }
    />
  );
}

/** Si el navegador sabe mostrar puntos en un campo de texto. */
function enmascarable(): boolean {
  return typeof CSS !== 'undefined' && CSS.supports('-webkit-text-security', 'disc');
}
