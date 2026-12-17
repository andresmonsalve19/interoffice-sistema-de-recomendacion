'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Dialogo } from '../../../../componentes/dialogo';
import { CabeceraIA, SeccionIA } from '../../../../componentes/ia';
import {
  Encabezado,
  ErrorCarga,
  Etiqueta,
  FILA,
  TD,
  TH,
  Tabla,
} from '../../../../componentes/tabla';
import { Boton, Campo, RegionMensaje } from '../../../../componentes/ui';
import { ErrorPanel, segmento } from '../../../../lib/api';
import { fechaCorta } from '../../../../lib/catalogo';
import { useConsulta, useEnvio } from '../../../../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../../../../lib/errores';
import {
  type ClaveIA,
  errorDeClave,
  limpiarClave,
  type ListadoClaves,
  NOMBRE_PROVEEDOR,
  type Proveedor,
  PROVEEDORES,
} from '../../../../lib/ia';
import { useSesion } from '../../../../lib/sesion';

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };

/** Pestaña «Claves» de Inteligencia artificial (diseño PanelIA). */
export default function PaginaClaves() {
  const consulta = useConsulta<ListadoClaves>('ia/claves');
  const { datos, error, recargar, cargando } = consulta;
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  // Los diálogos quedan montados: al cerrarse, el navegador devuelve el foco al botón que los abrió.
  const [abierto, setAbierto] = useState<'guardar' | 'quitar' | null>(null);
  const [proveedor, setProveedor] = useState<Proveedor>(PROVEEDORES[0]);
  // Tras quitar una clave su botón desaparece: el foco pasa a «Guardar clave» de ese proveedor.
  const enfocarAlRecargar = useRef<Proveedor | null>(null);
  const activaDe = (de: Proveedor) => datos?.activas.find((c) => c.proveedor === de) ?? null;

  useEffect(() => {
    const de = enfocarAlRecargar.current;
    if (!de || cargando || activaDe(de)) return;
    enfocarAlRecargar.current = null;
    document.querySelector<HTMLElement>(`[data-abrir="${de}"]`)?.focus();
  });

  function abrir(accion: 'guardar' | 'quitar', de: Proveedor) {
    setMensaje(null);
    setProveedor(de);
    setAbierto(accion);
  }

  function alTerminar(texto: string) {
    setAbierto(null);
    setMensaje({ texto, tono: 'exito' });
    recargar();
  }

  return (
    <div className="flex flex-col gap-[18px]">
      <CabeceraIA actual="/ia/claves" />
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />
      <SeccionIA
        titulo="Claves de los proveedores"
        idTitulo="titulo-claves"
        ayuda="Guardar, cambiar o quitar una clave pide confirmar su identidad."
      >
        {error ? (
          <ErrorCarga mensaje={error} alReintentar={recargar} desactualizado={datos !== null} />
        ) : null}
        {datos === null ? (
          error ? null : (
            <p role="status" className="text-suave">
              Cargando claves…
            </p>
          )
        ) : (
          <>
            <ul
              aria-busy={cargando}
              className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-3.5"
            >
              {PROVEEDORES.map((proveedor) => (
                <TarjetaClave
                  key={proveedor}
                  proveedor={proveedor}
                  activa={activaDe(proveedor)}
                  alAbrir={(accion) => abrir(accion, proveedor)}
                />
              ))}
            </ul>
            <ClavesAnteriores filas={datos.anteriores} />
          </>
        )}
      </SeccionIA>
      <GuardarClave
        abierto={abierto === 'guardar'}
        proveedor={proveedor}
        activa={activaDe(proveedor)}
        alCerrar={() => setAbierto(null)}
        alGuardar={alTerminar}
      />
      <QuitarClave
        abierto={abierto === 'quitar'}
        proveedor={proveedor}
        activa={activaDe(proveedor)}
        alCerrar={() => setAbierto(null)}
        alQuitar={(texto) => {
          enfocarAlRecargar.current = proveedor;
          alTerminar(texto);
        }}
        alFallar={(falla) => {
          setAbierto(null);
          setMensaje(resultadoDeError(falla));
          // Ya no está o la cambiaron en otra pestaña: se muestra lo que hay ahora.
          if (falla instanceof ErrorPanel && (falla.estado === 404 || falla.estado === 409)) {
            enfocarAlRecargar.current = proveedor;
            recargar();
          }
        }}
      />
    </div>
  );
}

/** Una tarjeta por proveedor: su estado, de qué clave se trata y los botones. */
function TarjetaClave({
  proveedor,
  activa,
  alAbrir,
}: {
  proveedor: Proveedor;
  activa: ClaveIA | null;
  alAbrir: (accion: 'guardar' | 'quitar') => void;
}) {
  const nombre = NOMBRE_PROVEEDOR[proveedor];
  const idTitulo = `clave-${proveedor.toLowerCase()}`;
  return (
    <li
      aria-labelledby={idTitulo}
      className="flex flex-col gap-2.5 rounded-xl border border-filete p-4"
    >
      <div className="flex items-center justify-between gap-3">
        <h3 id={idTitulo} className="font-sans text-[17px] font-bold text-tinta">
          {nombre}
        </h3>
        {activa === null ? (
          <Etiqueta>Sin clave</Etiqueta>
        ) : activa.requiereVolverAGuardar ? (
          <Etiqueta tono="alerta">Vuelva a guardarla</Etiqueta>
        ) : (
          <Etiqueta tono="bien">Activa</Etiqueta>
        )}
      </div>
      <p className="text-[13px] leading-normal text-suave">
        {activa ? (
          <>
            Termina en <span className="font-mono">…{activa.last4}</span>. Guardada el{' '}
            {fechaCorta(activa.createdAt)} por {activa.creadaPor}.
            {activa.requiereVolverAGuardar
              ? ' Se cifró con una llave maestra anterior y los agentes no pueden usarla: péguela de nuevo con «Cambiar clave».'
              : null}
          </>
        ) : (
          `Los agentes no pueden usar modelos de ${nombre} hasta que se guarde una clave.`
        )}
      </p>
      <div className="mt-auto flex flex-wrap gap-2">
        <Boton
          variante="secundario"
          tamano="chico"
          data-abrir={proveedor}
          onClick={() => alAbrir('guardar')}
        >
          {activa ? 'Cambiar clave' : 'Guardar clave'}
          <span className="sr-only"> de {nombre}</span>
        </Boton>
        {activa ? (
          <Boton variante="suave" tamano="chico" onClick={() => alAbrir('quitar')}>
            Quitar clave<span className="sr-only"> de {nombre}</span>
          </Boton>
        ) : null}
      </div>
    </li>
  );
}

/** Diseño: la ventana de la clave. La identidad se confirma después, con la de siempre. */
function GuardarClave({
  abierto,
  proveedor,
  activa,
  alCerrar,
  alGuardar,
}: {
  abierto: boolean;
  proveedor: Proveedor;
  activa: ClaveIA | null;
  alCerrar: () => void;
  alGuardar: (texto: string) => void;
}) {
  const { pedir } = useSesion();
  const nombre = NOMBRE_PROVEEDOR[proveedor];
  const [clave, setClave] = useState('');
  const [errorCampo, setErrorCampo] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const { ocupado, ejecutar } = useEnvio();

  /** La clave no se queda en la memoria de la página más de lo necesario. */
  function cerrar() {
    setClave('');
    setErrorCampo(null);
    setMensaje(null);
    alCerrar();
  }

  function guardar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const campo = evento.currentTarget.querySelector<HTMLInputElement>('[name="clave"]');
    /**
     * El error se anuncia en la región del diálogo y el foco va al campo después de pintarlo,
     * para que el lector lo lea con su descripción (WCAG 3.3.1).
     */
    const avisarCampo = (problema: string) => {
      setErrorCampo(problema);
      setMensaje({ texto: `Revise la clave: ${problema}`, tono: 'error' });
      requestAnimationFrame(() => campo?.focus());
    };
    void ejecutar(async () => {
      setMensaje(null);
      const problema = errorDeClave(clave);
      if (problema) {
        avisarCampo(problema);
        return;
      }
      setErrorCampo(null);
      try {
        const guardada = await pedir<ClaveIA>('ia/claves', {
          metodo: 'POST',
          cuerpo: { proveedor, clave: limpiarClave(clave) },
          accion: `guardar la clave de ${nombre}`,
        });
        setClave('');
        setErrorCampo(null);
        alGuardar(
          activa
            ? `Se guardó la clave de ${nombre}. Termina en …${guardada.last4}. Revoque la anterior en la consola de ${nombre}.`
            : `Se guardó la clave de ${nombre}. Termina en …${guardada.last4}.`,
        );
      } catch (falla) {
        const porCampo = erroresPorCampo(falla);
        if (porCampo['clave']) {
          avisarCampo(porCampo['clave']);
        } else {
          setMensaje(resultadoDeError(falla));
        }
      }
    });
  }

  return (
    <Dialogo
      abierto={abierto}
      tamano="chico"
      icono="llave"
      titulo={activa ? `Cambiar la clave de ${nombre}` : `Guardar la clave de ${nombre}`}
      descripcion="Se guarda cifrada. Después solo se verán sus últimos 4 caracteres."
      alCerrar={cerrar}
      alEnviar={guardar}
      ocupado={ocupado}
      pie={
        <>
          <Boton variante="secundario" onClick={cerrar}>
            Cancelar
          </Boton>
          <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
            Guardar clave
          </Boton>
        </>
      }
    >
      <Campo
        etiqueta={`Clave de ${nombre}`}
        name="clave"
        // Con puntos y sin ser «password»: el gestor de contraseñas no ofrece guardarla. Si el
        // navegador no sabe enmascarar, queda como contraseña.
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
        value={clave}
        onChange={(e) => setClave(e.target.value)}
        error={errorCampo}
        ayuda={
          activa
            ? `Reemplaza la que termina en …${activa.last4}, que se borra de aquí. Revóquela también en la consola de ${nombre}.`
            : 'Péguela tal como la da el proveedor.'
        }
      />
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
    </Dialogo>
  );
}

function QuitarClave({
  abierto,
  proveedor,
  activa,
  alCerrar,
  alQuitar,
  alFallar,
}: {
  abierto: boolean;
  proveedor: Proveedor;
  activa: ClaveIA | null;
  alCerrar: () => void;
  alQuitar: (texto: string) => void;
  alFallar: (falla: unknown) => void;
}) {
  const { pedir } = useSesion();
  const nombre = NOMBRE_PROVEEDOR[proveedor];
  const { ocupado, ejecutar } = useEnvio();

  function quitar() {
    if (!activa) return;
    void ejecutar(async () => {
      try {
        await pedir(`ia/claves/${segmento(activa.id)}`, {
          metodo: 'DELETE',
          accion: `quitar la clave de ${nombre}`,
        });
        alQuitar(`Se quitó la clave de ${nombre}. Revóquela también en la consola de ${nombre}.`);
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
      titulo={`¿Quitar la clave de ${nombre}?`}
      descripcion={
        activa
          ? `La clave que termina en …${activa.last4} se borra. Los agentes configurados con ${nombre} no podrán responder hasta que se guarde otra clave. Si ya no la va a usar, revóquela también en la consola de ${nombre}.`
          : null
      }
      alCerrar={alCerrar}
      ocupado={ocupado}
      pie={
        <>
          <Boton variante="secundario" onClick={alCerrar}>
            Cancelar
          </Boton>
          <Boton variante="peligro" ocupado={ocupado} textoOcupado="Quitando…" onClick={quitar}>
            Quitar clave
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

function ClavesAnteriores({ filas }: { filas: ListadoClaves['anteriores'] }) {
  return (
    <>
      <h3 id="titulo-anteriores" className="mt-1.5 font-sans text-base font-bold text-tinta">
        Claves anteriores, ya borradas
      </h3>
      {filas.length === 0 ? (
        <p className="text-[13px] text-suave">Aún no se ha quitado ni cambiado ninguna clave.</p>
      ) : (
        <Tabla titulo="Claves anteriores, ya borradas" anchoMinimo={680}>
          <Encabezado>
            <th scope="col" className={`${TH} w-[18%]`}>
              Proveedor
            </th>
            <th scope="col" className={`${TH} w-[16%]`}>
              Terminaba en
            </th>
            <th scope="col" className={`${TH} w-[26%]`}>
              Guardada por
            </th>
            <th scope="col" className={`${TH} w-[20%]`}>
              Guardada el
            </th>
            <th scope="col" className={`${TH} w-[20%]`}>
              Quitada el
            </th>
          </Encabezado>
          <tbody>
            {filas.map((fila) => (
              <tr key={fila.id} className={FILA}>
                <th scope="row" className={`${TD} text-left font-semibold`}>
                  {NOMBRE_PROVEEDOR[fila.proveedor]}
                </th>
                <td className={`${TD} font-mono`}>…{fila.last4}</td>
                <td className={TD}>{fila.creadaPor}</td>
                <td className={`${TD} tabular-nums`}>{fechaCorta(fila.createdAt)}</td>
                <td className={`${TD} tabular-nums`}>{fechaCorta(fila.quitadaEn)}</td>
              </tr>
            ))}
          </tbody>
        </Tabla>
      )}
    </>
  );
}
