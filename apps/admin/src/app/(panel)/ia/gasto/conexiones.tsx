'use client';

import Link from 'next/link';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Dialogo } from '../../../../componentes/dialogo';
import { ENLACE, Etiqueta } from '../../../../componentes/tabla';
import { AreaTexto, AYUDA, Aviso, Boton, Campo, RegionMensaje } from '../../../../componentes/ui';
import { fechaHora } from '../../../../lib/catalogo';
import { GUIAS, problemaRapido, textoDelError } from '../../../../lib/conexion-costos';
import { useEnvio } from '../../../../lib/datos';
import { resultadoDeError } from '../../../../lib/errores';
import type { GastoProveedores } from '../../../../lib/gasto';
import { NOMBRE_PROVEEDOR, type Proveedor, PROVEEDORES } from '../../../../lib/ia';
import { ErrorPanel, segmento } from '../../../../lib/api';
import { useSesion } from '../../../../lib/sesion';

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };
type EstadoProveedor = GastoProveedores['proveedores'][number];

/** Mientras hay una lectura pedida, la tabla se refresca cada tanto para mostrarla al llegar. */
const REFRESCO_PEDIDO_MS = 20_000;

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
  const { pedir } = useSesion();
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  // Los diálogos quedan montados: al cerrarse, el navegador devuelve el foco al botón que los abrió.
  const [abierto, setAbierto] = useState<'conectar' | 'desconectar' | null>(null);
  const [proveedor, setProveedor] = useState<Proveedor>(PROVEEDORES[0]);
  const enfocarAlRecargar = useRef<Proveedor | null>(null);
  const { ocupado: leyendo, ejecutar } = useEnvio();
  const estadoDe = (de: Proveedor) => datos.proveedores.find((p) => p.proveedor === de) ?? null;
  const pendiente = datos.proveedores.some((p) => p.pedidoAt !== null);

  useEffect(() => {
    if (!pendiente) return;
    const reloj = setInterval(recargar, REFRESCO_PEDIDO_MS);
    return () => clearInterval(reloj);
  }, [pendiente, recargar]);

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

  function leerAhora(de: Proveedor) {
    void ejecutar(async () => {
      setMensaje(null);
      try {
        await pedir(`ia/gasto/proveedores/${segmento(de)}/leer`, { metodo: 'POST' });
        setMensaje({
          texto: `Se pidió leer ${NOMBRE_PROVEEDOR[de]}. Tarda uno o dos minutos; esta tabla se actualiza sola.`,
          tono: 'exito',
        });
        recargar();
      } catch (falla) {
        setMensaje(resultadoDeError(falla));
      }
    });
  }

  function alTerminar(texto: string) {
    setAbierto(null);
    setMensaje({ texto, tono: 'exito' });
    recargar();
  }

  return (
    <div className="mt-6 flex flex-col gap-3.5 border-t border-filete pt-5">
      <h3 id="titulo-conectar-proveedores" className="font-sans text-[17px] font-bold text-tinta">
        Conectar los proveedores
      </h3>
      <p className={AYUDA}>
        Con una clave de administrador de cada proveedor, el sistema lee lo que cobró: cada 6 horas
        o cuando presione «Leer ahora». Los proveedores lo reportan por día y con unas horas de
        retraso. Lo «Calculado» sí se ve al momento, con cada mensaje, si el modelo tiene su precio
        en la pestaña{' '}
        <Link href="/ia/precios" className={ENLACE}>
          Precios
        </Link>
        .
      </p>
      {!datos.puedeConectar ? (
        <Aviso tono="advertencia" titulo="Todavía no se puede conectar">
          El servidor aún no tiene la llave para guardar estas claves. Se crea sola al desplegar la
          versión que trae esta función.
        </Aviso>
      ) : null}
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />
      <ul
        aria-labelledby="titulo-conectar-proveedores"
        className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-3.5"
      >
        {PROVEEDORES.map((p) => (
          <TarjetaConexion
            key={p}
            proveedor={p}
            estado={estadoDe(p)}
            puedeConectar={datos.puedeConectar}
            leyendo={leyendo}
            alConectar={() => abrir('conectar', p)}
            alDesconectar={() => abrir('desconectar', p)}
            alLeer={() => leerAhora(p)}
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
          setMensaje(resultadoDeError(falla));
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
  leyendo,
  alConectar,
  alDesconectar,
  alLeer,
}: {
  proveedor: Proveedor;
  estado: EstadoProveedor | null;
  puedeConectar: boolean;
  leyendo: boolean;
  alConectar: () => void;
  alDesconectar: () => void;
  alLeer: () => void;
}) {
  const nombre = NOMBRE_PROVEEDOR[proveedor];
  const idTitulo = `conexion-${proveedor.toLowerCase()}`;
  const conexion = estado?.conexion ?? null;
  const error = estado?.error ?? null;
  return (
    <li
      aria-labelledby={idTitulo}
      className="flex flex-col gap-2.5 rounded-xl border border-filete p-4"
    >
      <div className="flex items-center justify-between gap-3">
        <h4 id={idTitulo} className="font-sans text-[16px] font-bold text-tinta">
          {nombre}
        </h4>
        {!conexion ? (
          <Etiqueta tono="apagado">Sin conectar</Etiqueta>
        ) : estado?.pedidoAt ? (
          <Etiqueta>Leyendo…</Etiqueta>
        ) : error ? (
          <Etiqueta tono="error">Falló</Etiqueta>
        ) : estado?.leido ? (
          <Etiqueta tono="bien">Conectado</Etiqueta>
        ) : (
          <Etiqueta>Esperando la primera lectura</Etiqueta>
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
      {conexion && error && !estado?.pedidoAt ? (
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
          <span className="sr-only"> {nombre}</span>
        </Boton>
        {conexion ? (
          <>
            <Boton
              variante="secundario"
              tamano="chico"
              disabled={leyendo || estado?.pedidoAt !== null}
              onClick={alLeer}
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
  const [errorCampo, setErrorCampo] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const { ocupado, ejecutar } = useEnvio();

  /** La clave no se queda en la memoria de la página más de lo necesario. */
  function cerrar() {
    setTexto('');
    setTablaEditada(null);
    setErrorCampo(null);
    setMensaje(null);
    alCerrar();
  }

  function conectar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const campo = evento.currentTarget.querySelector<HTMLElement>('[name="credencial"]');
    const avisar = (problema: string) => {
      setErrorCampo(problema);
      setMensaje({ texto: `Revise lo que pegó: ${problema}`, tono: 'error' });
      requestAnimationFrame(() => campo?.focus());
    };
    void ejecutar(async () => {
      setMensaje(null);
      const problema = problemaRapido(proveedor, texto, tabla);
      if (problema) {
        avisar(problema);
        return;
      }
      setErrorCampo(null);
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
        alConectar(
          `${nombre} quedó conectado (termina en …${r.ultimos4}). La primera lectura llega en uno o dos minutos.`,
        );
      } catch (falla) {
        if (falla instanceof ErrorPanel && falla.estado === 400) {
          avisar(falla.message);
        } else {
          setMensaje(resultadoDeError(falla));
        }
      }
    });
  }

  return (
    <Dialogo
      abierto={abierto}
      tamano="ancho"
      icono="llave"
      titulo={conexion ? `Cambiar la clave de ${nombre}` : `Conectar el gasto real de ${nombre}`}
      descripcion="Siga estos pasos una sola vez. La clave se guarda cifrada y después solo se ven sus últimos 4 caracteres."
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
      <ol className="m-0 flex list-none flex-col gap-3 p-0 [overflow-wrap:anywhere]">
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
                    <span className="sr-only"> (se abre en otra pestaña)</span>
                  </a>
                </>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
      <Aviso tono="info">{guia.nota}</Aviso>
      {guia.conTabla ? (
        // Los nombres de las tablas son una sola palabra larga: que se partan en el celular.
        <div className="flex flex-col gap-4 [overflow-wrap:anywhere]">
          <AreaTexto
            etiqueta={guia.etiquetaCampo}
            name="credencial"
            rows={5}
            codigo
            autoComplete="off"
            spellCheck={false}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            error={errorCampo}
            ayuda={guia.ayudaCampo}
          />
          <Campo
            etiqueta="Nombre de la tabla en BigQuery"
            name="tabla"
            autoComplete="off"
            spellCheck={false}
            value={tabla}
            onChange={(e) => setTablaEditada(e.target.value)}
            ayuda="Por ejemplo: mi-proyecto.facturacion.gcp_billing_export_v1_01A2B3_C4D5E6_F7G8H9"
          />
        </div>
      ) : (
        <Campo
          etiqueta={guia.etiquetaCampo}
          name="credencial"
          // Con puntos y sin ser «password»: el gestor de contraseñas no ofrece guardarla.
          type={enmascarable() ? 'text' : 'password'}
          enmascarado
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          data-1p-ignore=""
          data-lpignore="true"
          data-bwignore=""
          data-form-type="other"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          error={errorCampo}
          ayuda={
            conexion
              ? `${guia.ayudaCampo} Reemplaza la que termina en …${conexion.ultimos4}; revoque la anterior en la consola de ${nombre}.`
              : guia.ayudaCampo
          }
        />
      )}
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
