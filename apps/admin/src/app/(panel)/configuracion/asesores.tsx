'use client';

import { type FormEvent, useId, useRef, useState } from 'react';
import { Dialogo } from '../../../componentes/dialogo';
import { Etiqueta } from '../../../componentes/tabla';
import { AYUDA, Boton, Campo, RegionMensaje } from '../../../componentes/ui';
import {
  type Asesor,
  type CampoAsesor,
  erroresAsesorDeLaApi,
  problemasAsesor,
} from '../../../lib/asesores';
import { ErrorPanel } from '../../../lib/api';
import { useEnvio } from '../../../lib/datos';
import { resultadoDeError } from '../../../lib/errores';
import { useSesion } from '../../../lib/sesion';
import { type Resultado, SECCION, TITULO } from './estilos';

/**
 * Los asesores comerciales (ADR-051): cada uno con su nombre y su celular. En el sitio salen como
 * «Hablar con …», sin el número. Se guarda la lista entera, con la que se veía al editarla: si otra
 * persona la cambió en el medio, la API no la pisa.
 */
export function Asesores({
  asesores,
  maximo,
  largoNombre,
  alGuardar,
}: {
  asesores: readonly Asesor[];
  maximo: number;
  largoNombre: number;
  alGuardar: () => void;
}) {
  const { pedir } = useSesion();
  const id = useId();
  const [mensaje, setMensaje] = useState<Resultado | null>(null);
  /** El que se edita (su lugar en la lista) o `nuevo`; `vez` deja el formulario como nuevo. */
  const [editor, setEditor] = useState<{ cual: number | 'nuevo' | null; vez: number }>({
    cual: null,
    vez: 0,
  });
  const [quitando, setQuitando] = useState<number | null>(null);
  const [errorQuitar, setErrorQuitar] = useState<string | null>(null);
  const { ocupado, ejecutar } = useEnvio();
  const agregar = useRef<HTMLDivElement>(null);
  const lleno = asesores.length >= maximo;
  const sinNombre = asesores.filter((a) => a.nombre === null).length;

  const guardar = (lista: readonly Asesor[], accion: string) =>
    pedir('configuracion/asesores', {
      metodo: 'PUT',
      cuerpo: { asesores: lista, vista: asesores },
      accion,
    });

  function abrir(cual: number | 'nuevo') {
    setMensaje(null);
    setEditor((e) => ({ cual, vez: e.vez + 1 }));
  }

  function quitar(indice: number) {
    const asesor = asesores[indice];
    if (!asesor) return;
    void ejecutar(async () => {
      setErrorQuitar(null);
      try {
        await guardar(
          asesores.filter((_, i) => i !== indice),
          `quitar a ${comoSeLlama(asesor)}`,
        );
        setQuitando(null);
        setMensaje({
          texto: `${comoSeLlama(asesor)} ya no sale en el sitio. Queda en la auditoría.`,
          tono: 'exito',
        });
        alGuardar();
        // Su fila ya no está: el foco pasa a «Agregar asesor».
        requestAnimationFrame(() => agregar.current?.querySelector('button')?.focus());
      } catch (falla) {
        setErrorQuitar(resultadoDeError(falla).texto);
      }
    });
  }

  const porQuitar = quitando === null ? null : (asesores[quitando] ?? null);
  return (
    <section aria-labelledby={`${id}-titulo`} className={SECCION}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-[1_1_300px]">
          <h2 id={`${id}-titulo`} className={TITULO}>
            Asesores comerciales
          </h2>
          <p className={AYUDA}>
            Salen en el sitio como «Hablar con» y su nombre: el botón abre WhatsApp con ese asesor y
            «Llamar» marca su número. El número solo se escribe en la cotización en PDF y en los
            correos.
          </p>
        </div>
        <div ref={agregar}>
          <Boton
            onClick={() => {
              if (!lleno) abrir('nuevo');
            }}
            aria-disabled={lleno || undefined}
          >
            Agregar asesor
          </Boton>
        </div>
      </div>
      {lleno ? <p className={AYUDA}>Puede tener hasta {maximo} asesores.</p> : null}
      {sinNombre > 0 ? (
        <p className="rounded-lg border-l-4 border-indigo bg-lila px-4 py-3 text-sm text-tinta">
          {sinNombre === 1 ? 'Hay un asesor sin nombre' : `Hay ${sinNombre} asesores sin nombre`}:
          mientras se lo pone, el sitio dice «Hablar con un asesor».
        </p>
      ) : null}
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      <ul aria-label="Asesores comerciales" className="m-0 flex list-none flex-col p-0">
        {asesores.map((asesor, indice) => (
          <li
            key={asesor.telefono}
            className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-filete-claro py-3 first:border-t-0"
          >
            <div className="flex min-w-0 flex-[1_1_220px] flex-col gap-0.5">
              {asesor.nombre === null ? (
                <span>
                  <Etiqueta tono="alerta">Sin nombre</Etiqueta>
                </span>
              ) : (
                <b className="font-semibold break-words text-tinta">{asesor.nombre}</b>
              )}
              <span className="cifra text-suave">{asesor.telefono}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Boton
                variante="secundario"
                tamano="chico"
                aria-label={`${asesor.nombre === null ? 'Poner nombre' : 'Editar'} a ${comoSeLlama(asesor)}`}
                onClick={() => abrir(indice)}
              >
                {asesor.nombre === null ? 'Poner nombre' : 'Editar'}
              </Boton>
              {asesores.length > 1 ? (
                <Boton
                  variante="suave"
                  tamano="chico"
                  aria-label={`Eliminar a ${comoSeLlama(asesor)}`}
                  onClick={() => {
                    setMensaje(null);
                    setErrorQuitar(null);
                    setQuitando(indice);
                  }}
                >
                  Eliminar
                </Boton>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {asesores.length === 1 ? (
        <p className={AYUDA}>
          Para eliminar a este, agregue antes a otro: los clientes necesitan a quién escribirle.
        </p>
      ) : null}
      <EditorAsesor
        key={editor.vez}
        cual={editor.cual}
        asesores={asesores}
        largoNombre={largoNombre}
        guardar={guardar}
        alCerrar={() => setEditor((e) => ({ ...e, cual: null }))}
        alGuardar={(texto) => {
          setEditor((e) => ({ ...e, cual: null }));
          setMensaje({ texto, tono: 'exito' });
          alGuardar();
        }}
      />
      <Dialogo
        abierto={porQuitar !== null}
        alCerrar={() => setQuitando(null)}
        tamano="chico"
        peligro
        icono="alerta"
        titulo={`¿Eliminar a ${porQuitar ? comoSeLlama(porQuitar) : 'este asesor'}?`}
        descripcion="Deja de salir en el sitio, en lo que dice Offi, en las cotizaciones nuevas y en los correos. Las cotizaciones ya enviadas no cambian."
        ocupado={ocupado}
        pie={
          <>
            <Boton
              variante="secundario"
              onClick={() => {
                if (!ocupado) setQuitando(null);
              }}
              aria-disabled={ocupado || undefined}
            >
              Cancelar
            </Boton>
            <Boton
              variante="peligro"
              ocupado={ocupado}
              textoOcupado="Eliminando…"
              onClick={() => {
                if (quitando !== null) quitar(quitando);
              }}
            >
              Eliminar
            </Boton>
          </>
        }
      >
        <RegionMensaje mensaje={errorQuitar} />
      </Dialogo>
    </section>
  );
}

function comoSeLlama(asesor: Asesor): string {
  return asesor.nombre ?? `el asesor del ${asesor.telefono}`;
}

/** Agregar o editar un asesor: su nombre y su celular. */
function EditorAsesor({
  cual,
  asesores,
  largoNombre,
  guardar,
  alCerrar,
  alGuardar,
}: {
  cual: number | 'nuevo' | null;
  asesores: readonly Asesor[];
  largoNombre: number;
  guardar: (lista: readonly Asesor[], accion: string) => Promise<unknown>;
  alCerrar: () => void;
  alGuardar: (texto: string) => void;
}) {
  const actual = typeof cual === 'number' ? (asesores[cual] ?? null) : null;
  const [nombre, setNombre] = useState(actual?.nombre ?? '');
  const [telefono, setTelefono] = useState(actual?.telefono ?? '');
  const [errores, setErrores] = useState<Partial<Record<CampoAsesor, string>>>({});
  const [mensaje, setMensaje] = useState<Resultado | null>(null);
  const { ocupado, ejecutar } = useEnvio();
  const cuerpo = useRef<HTMLDivElement>(null);
  const nuevo = cual === 'nuevo';

  function marcar(encontrados: Partial<Record<CampoAsesor, string>>) {
    setErrores(encontrados);
    requestAnimationFrame(() =>
      cuerpo.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
    );
  }

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    void ejecutar(async () => {
      setMensaje(null);
      const escrito = { nombre: nombre.trim().replace(/\s+/g, ' '), telefono: telefono.trim() };
      const indice = typeof cual === 'number' ? cual : asesores.length;
      const problemas = problemasAsesor(
        escrito,
        asesores.filter((_, i) => i !== indice),
        largoNombre,
      );
      if (Object.keys(problemas).length > 0) {
        marcar(problemas);
        return;
      }
      setErrores({});
      if (actual && actual.nombre === escrito.nombre && actual.telefono === escrito.telefono) {
        alCerrar();
        return;
      }
      const lista = nuevo
        ? [...asesores, escrito]
        : asesores.map((a, i) => (i === indice ? escrito : a));
      try {
        await guardar(
          lista,
          nuevo ? 'agregar un asesor' : `cambiar los datos de ${escrito.nombre}`,
        );
        alGuardar(
          nuevo
            ? `${escrito.nombre} ya sale en el sitio como «Hablar con ${escrito.nombre}».`
            : `Datos de ${escrito.nombre} guardados. El sitio ya los muestra.`,
        );
      } catch (falla) {
        const deLaApi =
          falla instanceof ErrorPanel ? erroresAsesorDeLaApi(falla.detalles, indice) : {};
        if (Object.keys(deLaApi).length > 0) marcar(deLaApi);
        else setMensaje(resultadoDeError(falla));
      }
    });
  }

  return (
    <Dialogo
      abierto={cual !== null}
      alCerrar={alCerrar}
      icono={nuevo ? 'agregar' : 'persona'}
      titulo={nuevo ? 'Agregar asesor' : 'Datos del asesor'}
      descripcion="Los clientes ven el nombre; el número abre su WhatsApp."
      alEnviar={enviar}
      ocupado={ocupado}
      pie={
        <>
          <Boton
            variante="secundario"
            onClick={() => {
              if (!ocupado) alCerrar();
            }}
            aria-disabled={ocupado || undefined}
          >
            Cancelar
          </Boton>
          <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
            {nuevo ? 'Agregar' : 'Guardar'}
          </Boton>
        </>
      }
    >
      <div ref={cuerpo} className="contents">
        <Campo
          etiqueta="Nombre"
          name="nombre-asesor"
          autoComplete="off"
          required
          maxLength={largoNombre}
          value={nombre}
          onChange={(e) => setNombre(e.target.value)}
          ayuda="Como quiere que lo vean los clientes: «Hablar con» y este nombre."
          error={errores.nombre ?? null}
        />
        <Campo
          etiqueta="Celular con WhatsApp"
          name="telefono-asesor"
          type="tel"
          inputMode="tel"
          autoComplete="off"
          required
          maxLength={30}
          placeholder="300 123 45 67"
          value={telefono}
          onChange={(e) => setTelefono(e.target.value)}
          ayuda="De Colombia, los 10 dígitos. De otro país, con + y su indicativo."
          error={errores.telefono ?? null}
        />
        <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      </div>
    </Dialogo>
  );
}
