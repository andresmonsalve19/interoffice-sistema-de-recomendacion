'use client';

import { type FormEvent, type ReactNode, useId, useRef, useState } from 'react';
import { Dialogo } from '../../../componentes/dialogo';
import { ErrorCarga, Etiqueta } from '../../../componentes/tabla';
import { AreaTexto, AYUDA, Boton, FOCO, RegionMensaje } from '../../../componentes/ui';
import type { TextoLegal, TipoTextoLegal, TodoAjustes } from '../../../lib/ajustes';
import { fechaHora } from '../../../lib/catalogo';
import { useConsulta, useEnvio } from '../../../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../../../lib/errores';
import { useSesion } from '../../../lib/sesion';
import { type Resultado, SECCION, TITULO } from './estilos';

interface Ficha {
  nombre: string;
  donde: string;
  /** Qué pasa al publicar una versión nueva. */
  alPublicar: string;
  escritura: ReactNode;
}

const TEXTOS: Record<TipoTextoLegal, Ficha> = {
  AUTORIZACION: {
    nombre: 'Autorización de datos',
    donde: 'El texto que acepta quien crea su cuenta.',
    alPublicar:
      'Lo aceptan los clientes nuevos desde que lo publique. Los que ya aceptaron una versión conservan la suya y no se les vuelve a preguntar.',
    escritura: 'Deje una línea en blanco entre un párrafo y otro.',
  },
  SEGUIMIENTO: {
    nombre: 'Casilla del seguimiento comercial',
    donde: 'La casilla aparte y opcional: si la acepta, comercial puede contactarlo.',
    alPublicar:
      'La ven los clientes nuevos desde que lo publique. Los que ya la aceptaron siguen con el seguimiento.',
    escritura: 'Es el texto que va junto a la casilla.',
  },
  POLITICA: {
    nombre: 'Política de tratamiento de datos',
    donde: 'La página «Política de tratamiento de datos» del sitio.',
    alPublicar: 'La página muestra el texto nuevo, con su fecha, desde que lo publique.',
    escritura: (
      <>
        Un título empieza por <code>##</code>, cada punto de una lista por <code>-</code> y la
        negrita va entre <code>**</code>. <code>{'{vigente_desde}'}</code> se cambia por la fecha en
        que publique el texto.
      </>
    ),
  },
};
const TIPOS = Object.keys(TEXTOS) as TipoTextoLegal[];

/**
 * Los tres textos legales del sitio (ADR-051). Cada cambio es una versión nueva que no se borra:
 * es la prueba de lo que aceptó cada cliente.
 */
export function TextosLegales({ datos, alGuardar }: { datos: TodoAjustes; alGuardar: () => void }) {
  const id = useId();
  const [editor, setEditor] = useState<{ tipo: TipoTextoLegal | null; vez: number }>({
    tipo: null,
    vez: 0,
  });
  const [historial, setHistorial] = useState<TipoTextoLegal | null>(null);
  const [mensaje, setMensaje] = useState<Resultado | null>(null);
  return (
    <section aria-labelledby={`${id}-titulo`} className={SECCION}>
      <div>
        <h2 id={`${id}-titulo`} className={TITULO}>
          Textos legales
        </h2>
        <p className={AYUDA}>
          Al cambiar uno se publica una versión nueva y la anterior queda guardada como prueba de lo
          que aceptó cada cliente. Son textos de la Ley 1581: conviene que los revise un abogado
          antes de publicarlos.
        </p>
      </div>
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      {TIPOS.map((tipo) => {
        const { nombre, donde } = TEXTOS[tipo];
        const { texto, version } = datos.textosLegales[tipo];
        return (
          <div
            key={tipo}
            className="flex flex-col gap-2 border-t border-filete-claro pt-4 first-of-type:border-t-0"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-[1_1_260px]">
                <h3 className="flex flex-wrap items-center gap-1.5 text-[15px] font-semibold text-tinta">
                  {nombre} <Etiqueta>Versión {version}</Etiqueta>
                </h3>
                <p className={AYUDA}>{donde}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Boton
                  variante="secundario"
                  tamano="chico"
                  aria-label={`Editar: ${nombre}`}
                  onClick={() => {
                    setMensaje(null);
                    setEditor((e) => ({ tipo, vez: e.vez + 1 }));
                  }}
                >
                  Editar
                </Boton>
                <Boton
                  variante="suave"
                  tamano="chico"
                  aria-label={`Ver las versiones: ${nombre}`}
                  onClick={() => setHistorial(tipo)}
                >
                  Versiones
                </Boton>
              </div>
            </div>
            <TextoGuardado texto={texto} nombre={nombre} />
          </div>
        );
      })}
      {editor.tipo ? (
        <EditorTexto
          key={editor.vez}
          tipo={editor.tipo}
          actual={datos.textosLegales[editor.tipo]}
          topes={datos.definiciones.textosLegales[editor.tipo]}
          alCerrar={() => setEditor((e) => ({ ...e, tipo: null }))}
          alPublicar={(publicado) => {
            const { nombre } = TEXTOS[editor.tipo!];
            setEditor((e) => ({ ...e, tipo: null }));
            setMensaje({
              texto: `Se publicó la versión ${publicado.version} de «${nombre}». El sitio ya la muestra.`,
              tono: 'exito',
            });
            alGuardar();
          }}
        />
      ) : null}
      {historial ? (
        <Versiones key={historial} tipo={historial} alCerrar={() => setHistorial(null)} />
      ) : null}
    </section>
  );
}

/** El texto tal como se escribió; uno largo se recorre dentro de su caja. */
function TextoGuardado({ texto, nombre }: { texto: string; nombre: string }) {
  return (
    <div
      role="region"
      aria-label={`Texto de ${nombre}`}
      tabIndex={0}
      className={`max-h-[220px] overflow-y-auto rounded-campo border-[1.5px] border-filete bg-arena-clara px-3 py-2.5 leading-normal whitespace-pre-line text-tinta ${FOCO}`}
    >
      {texto}
    </div>
  );
}

function EditorTexto({
  tipo,
  actual,
  topes,
  alCerrar,
  alPublicar,
}: {
  tipo: TipoTextoLegal;
  actual: TextoLegal;
  topes: { min: number; max: number };
  alCerrar: () => void;
  alPublicar: (publicado: TextoLegal) => void;
}) {
  const { pedir } = useSesion();
  const { nombre, alPublicar: consecuencia, escritura } = TEXTOS[tipo];
  const [texto, setTexto] = useState(actual.texto);
  const [error, setError] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<Resultado | null>(null);
  const { ocupado, ejecutar } = useEnvio();
  const cuerpo = useRef<HTMLDivElement>(null);

  function marcar(problema: string) {
    setError(problema);
    requestAnimationFrame(() => cuerpo.current?.querySelector('textarea')?.focus());
  }

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    void ejecutar(async () => {
      setMensaje(null);
      setError(null);
      const escrito = texto.trim();
      if (escrito.length < topes.min) {
        marcar(`Es muy corto: escriba al menos ${topes.min} caracteres.`);
        return;
      }
      if (escrito === actual.texto) {
        setMensaje({ texto: 'No hay cambios que publicar.', tono: 'info' });
        return;
      }
      try {
        const publicado = await pedir<TextoLegal>(`configuracion/textos-legales/${tipo}`, {
          metodo: 'PUT',
          cuerpo: { texto, versionVista: actual.version },
          accion: `publicar el texto nuevo de «${nombre}»`,
        });
        alPublicar(publicado);
      } catch (falla) {
        const { texto: delTexto } = erroresPorCampo(falla);
        if (delTexto) marcar(delTexto);
        else setMensaje(resultadoDeError(falla));
      }
    });
  }

  return (
    <Dialogo
      abierto
      alCerrar={alCerrar}
      tamano="ancho"
      icono="editar"
      titulo={nombre}
      descripcion={consecuencia}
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
          <Boton type="submit" ocupado={ocupado} textoOcupado="Publicando…">
            Publicar el texto
          </Boton>
        </>
      }
    >
      <div ref={cuerpo} className="contents">
        <AreaTexto
          etiqueta="Texto"
          name="texto-legal"
          rows={tipo === 'SEGUIMIENTO' ? 5 : 16}
          maxLength={topes.max}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          ayuda={escritura}
          error={error}
        />
        <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      </div>
    </Dialogo>
  );
}

interface VersionTexto extends TextoLegal {
  /** `null`: la que trae el sistema. */
  createdAt: string | null;
}

function Versiones({ tipo, alCerrar }: { tipo: TipoTextoLegal; alCerrar: () => void }) {
  const versiones = useConsulta<{ filas: VersionTexto[] }>(`configuracion/textos-legales/${tipo}`);
  return (
    <Dialogo
      abierto
      alCerrar={alCerrar}
      tamano="ancho"
      icono="editar"
      titulo={`Versiones: ${TEXTOS[tipo].nombre}`}
      descripcion="De la más nueva a la primera. No se cambian ni se borran."
      pie={
        <Boton variante="secundario" onClick={alCerrar}>
          Cerrar
        </Boton>
      }
    >
      {versiones.error ? (
        <ErrorCarga mensaje={versiones.error} alReintentar={versiones.recargar} />
      ) : !versiones.datos ? (
        <p role="status" className="text-suave">
          Cargando las versiones…
        </p>
      ) : (
        versiones.datos.filas.map((v, indice) => (
          <details key={v.version} className="rounded-campo border border-filete px-3.5 py-2.5">
            <summary className={`min-h-6 cursor-pointer rounded font-semibold text-tinta ${FOCO}`}>
              Versión {v.version}
              {indice === 0 ? ' (la que rige)' : ''}
              <span className="ml-2 text-sm font-normal text-suave">
                {v.createdAt ? `Publicada el ${fechaHora(v.createdAt)}` : 'La que trae el sistema'}
              </span>
            </summary>
            <p className="mt-2.5 leading-normal whitespace-pre-line text-tinta">{v.texto}</p>
          </details>
        ))
      )}
    </Dialogo>
  );
}
