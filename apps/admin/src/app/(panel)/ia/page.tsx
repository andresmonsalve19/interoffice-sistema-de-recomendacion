'use client';

import Link from 'next/link';
import { type FormEvent, useRef, useState } from 'react';
import {
  ENLACE,
  ENLACE_SUELTO,
  Encabezado,
  ErrorCarga,
  Etiqueta,
  FILA,
  SinDato,
  TD,
  TH,
  Tabla,
} from '../../../componentes/tabla';
import { Boton, Campo, Confirmacion, FOCO, RegionMensaje, Tarjeta } from '../../../componentes/ui';
import { ErrorPanel, segmento } from '../../../lib/api';
import { fechaHora } from '../../../lib/catalogo';
import { useConsulta, useEnvio } from '../../../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../../../lib/errores';
import {
  AGENTE,
  type ClaveIA,
  errorDeClave,
  type FilaAgente,
  limpiarClave,
  type ListadoClaves,
  NOMBRE_PROVEEDOR,
  type Proveedor,
  PROVEEDORES,
  textoTemperatura,
} from '../../../lib/ia';
import { useSesion } from '../../../lib/sesion';

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };

export default function PaginaIa() {
  const claves = useConsulta<ListadoClaves>('ia/claves');
  const agentes = useConsulta<{ filas: FilaAgente[] }>('ia/agentes');
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);

  function alCambiarClave(texto: string) {
    setMensaje({ texto, tono: 'exito' });
    claves.recargar();
    // Los agentes muestran si su proveedor tiene clave.
    agentes.recargar();
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-neutral-900">Inteligencia artificial</h1>
        <p className="mt-1 max-w-3xl text-neutral-700">
          Las claves de los proveedores, el modelo de cada agente y sus prompts. Las claves se
          guardan cifradas: después de guardarlas solo se ven sus últimos 4 caracteres.
        </p>
        <ul className="mt-2 flex flex-col">
          <li>
            <Link href="/ia/gasto" className={ENLACE_SUELTO}>
              Ver el gasto de la IA y su presupuesto
            </Link>
          </li>
          <li>
            <Link href="/ia/precios" className={ENLACE_SUELTO}>
              Ver y registrar los precios de los modelos
            </Link>
          </li>
          <li>
            <Link href="/ia/propuestas" className={ENLACE_SUELTO}>
              Revisar las propuestas del optimizador
            </Link>
          </li>
          <li>
            <Link href="/ia/casos" className={ENLACE_SUELTO}>
              Ver la memoria de casos exitosos
            </Link>
          </li>
        </ul>
      </div>
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />
      <Claves
        consulta={claves}
        alCambiar={alCambiarClave}
        alEmpezar={() => setMensaje(null)}
        alDesactualizarse={() => {
          claves.recargar();
          agentes.recargar();
        }}
      />
      <Agentes consulta={agentes} />
    </div>
  );
}

function Claves({
  consulta,
  alCambiar,
  alEmpezar,
  alDesactualizarse,
}: {
  consulta: ReturnType<typeof useConsulta<ListadoClaves>>;
  alCambiar: (texto: string) => void;
  alEmpezar: () => void;
  alDesactualizarse: () => void;
}) {
  const { datos, error, recargar, cargando } = consulta;
  return (
    <Tarjeta>
      <h2 className="text-lg font-semibold text-neutral-900">Claves de los proveedores</h2>
      <p className="mt-1 text-sm text-neutral-700">
        Guardar, cambiar o quitar una clave pide confirmar su identidad.
      </p>
      <div className="mt-4 flex flex-col gap-4">
        {error ? (
          <ErrorCarga mensaje={error} alReintentar={recargar} desactualizado={datos !== null} />
        ) : null}
        {datos === null ? (
          error ? null : (
            <p role="status" className="text-neutral-700">
              Cargando claves…
            </p>
          )
        ) : (
          <>
            <ul className="flex flex-col divide-y divide-neutral-200" aria-busy={cargando}>
              {PROVEEDORES.map((proveedor) => (
                <ClaveProveedor
                  key={proveedor}
                  proveedor={proveedor}
                  activa={datos.activas.find((c) => c.proveedor === proveedor) ?? null}
                  alCambiar={alCambiar}
                  alEmpezar={alEmpezar}
                  alDesactualizarse={alDesactualizarse}
                />
              ))}
            </ul>
            {datos.anteriores.length > 0 ? <ClavesAnteriores filas={datos.anteriores} /> : null}
          </>
        )}
      </div>
    </Tarjeta>
  );
}

/** La clave de un proveedor: su estado y el formulario para guardarla, cambiarla o quitarla. */
function ClaveProveedor({
  proveedor,
  activa,
  alCambiar,
  alEmpezar,
  alDesactualizarse,
}: {
  proveedor: Proveedor;
  activa: ClaveIA | null;
  alCambiar: (texto: string) => void;
  /** Otra acción empieza: el aviso de la anterior ya no aplica. */
  alEmpezar: () => void;
  /** La clave cambió en otra pestaña: hay que volver a leer. */
  alDesactualizarse: () => void;
}) {
  const { pedir } = useSesion();
  const nombre = NOMBRE_PROVEEDOR[proveedor];
  const [abierto, setAbierto] = useState<'formulario' | 'quitar' | null>(null);
  const [clave, setClave] = useState('');
  const [errorCampo, setErrorCampo] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const { ocupado, ejecutar } = useEnvio();
  const botonAbrir = useRef<HTMLButtonElement>(null);
  const botonQuitar = useRef<HTMLButtonElement>(null);
  const idTitulo = `clave-${proveedor.toLowerCase()}`;

  function cerrar(foco: 'abrir' | 'quitar') {
    setAbierto(null);
    setClave('');
    setErrorCampo(null);
    // El formulario se desmonta: el foco vuelve al botón que lo abrió (WCAG 2.4.3).
    setTimeout(() => (foco === 'abrir' ? botonAbrir : botonQuitar).current?.focus(), 0);
  }

  function guardar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const campo = evento.currentTarget.querySelector<HTMLInputElement>('[name="clave"]');
    void ejecutar(async () => {
      setMensaje(null);
      const problema = errorDeClave(clave);
      if (problema) {
        setErrorCampo(problema);
        campo?.focus();
        return;
      }
      setErrorCampo(null);
      try {
        const guardada = await pedir<ClaveIA>('ia/claves', {
          metodo: 'POST',
          cuerpo: { proveedor, clave: limpiarClave(clave) },
          accion: `guardar la clave de ${nombre}`,
        });
        // La clave no se queda en la memoria de la página más de lo necesario.
        setClave('');
        cerrar('abrir');
        alCambiar(
          activa
            ? `Clave de ${nombre} cambiada. Termina en ${guardada.last4}. Revoque la anterior en la consola de ${nombre}.`
            : `Clave de ${nombre} guardada. Termina en ${guardada.last4}.`,
        );
      } catch (error) {
        const porCampo = erroresPorCampo(error);
        if (porCampo['clave']) {
          setErrorCampo(porCampo['clave']);
          campo?.focus();
        } else {
          setMensaje(resultadoDeError(error));
        }
      }
    });
  }

  function quitar() {
    if (!activa) return;
    void ejecutar(async () => {
      setMensaje(null);
      try {
        await pedir(`ia/claves/${segmento(activa.id)}`, {
          metodo: 'DELETE',
          accion: `quitar la clave de ${nombre}`,
        });
        setAbierto(null);
        // El botón «Quitar» desaparece: el foco va a «Guardar clave».
        setTimeout(() => botonAbrir.current?.focus(), 0);
        alCambiar(`Clave de ${nombre} quitada. Revóquela también en la consola de ${nombre}.`);
      } catch (error) {
        setMensaje(resultadoDeError(error));
        // Ya no está o la cambiaron en otra pestaña: se muestra lo que hay ahora.
        if (error instanceof ErrorPanel && (error.estado === 404 || error.estado === 409)) {
          setAbierto(null);
          alDesactualizarse();
        }
      }
    });
  }

  return (
    <li className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0" aria-labelledby={idTitulo}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 id={idTitulo} className="font-semibold text-neutral-900">
            {nombre}
          </h3>
          <p className="text-sm text-neutral-700">
            {activa ? (
              <>
                {activa.requiereVolverAGuardar ? (
                  <Etiqueta tono="alerta">Vuelva a guardarla</Etiqueta>
                ) : (
                  <Etiqueta tono="bien">Activa</Etiqueta>
                )}{' '}
                Termina en <span className="font-mono">{activa.last4}</span> · guardada por{' '}
                {activa.creadaPor} el {fechaHora(activa.createdAt)}
              </>
            ) : (
              <Etiqueta tono="apagado">Sin clave</Etiqueta>
            )}
          </p>
          {activa?.requiereVolverAGuardar ? (
            <p className="mt-1 max-w-xl text-sm text-neutral-700">
              Se cifró con una llave maestra anterior y los agentes no pueden usarla. Pegue de nuevo
              la clave con «Cambiar clave».
            </p>
          ) : null}
        </div>
        {abierto === null ? (
          <div className="flex flex-wrap gap-3">
            <Boton
              ref={botonAbrir}
              variante="secundario"
              onClick={() => {
                setMensaje(null);
                alEmpezar();
                setAbierto('formulario');
              }}
            >
              {activa ? 'Cambiar clave' : 'Guardar clave'}
              <span className="sr-only"> de {nombre}</span>
            </Boton>
            {activa ? (
              <Boton
                ref={botonQuitar}
                variante="secundario"
                onClick={() => {
                  setMensaje(null);
                  alEmpezar();
                  setAbierto('quitar');
                }}
              >
                Quitar<span className="sr-only"> la clave de {nombre}</span>
              </Boton>
            ) : null}
          </div>
        ) : null}
      </div>
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      {abierto === 'formulario' ? (
        <form onSubmit={guardar} noValidate className="flex max-w-xl flex-col gap-3">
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
            autoFocus
            value={clave}
            onChange={(e) => setClave(e.target.value)}
            error={errorCampo}
            ayuda={
              activa
                ? `Reemplaza la que termina en ${activa.last4}, que se borra de aquí. Revóquela también en la consola de ${nombre}.`
                : 'Péguela tal como la da el proveedor.'
            }
          />
          <div className="flex flex-wrap gap-3">
            <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
              Guardar clave
            </Boton>
            <Boton variante="secundario" onClick={() => cerrar('abrir')}>
              Cancelar
            </Boton>
          </div>
        </form>
      ) : null}
      {abierto === 'quitar' && activa ? (
        <Confirmacion
          titulo={`¿Quitar la clave de ${nombre}?`}
          textoConfirmar="Quitar clave"
          textoOcupado="Quitando…"
          ocupado={ocupado}
          alConfirmar={quitar}
          alCancelar={() => cerrar('quitar')}
        >
          <p>
            La clave que termina en {activa.last4} se borra. Los agentes configurados con {nombre}{' '}
            no podrán responder hasta que se guarde otra clave. Si ya no la va a usar, revóquela
            también en la consola de {nombre}.
          </p>
        </Confirmacion>
      ) : null}
    </li>
  );
}

/** Si el navegador sabe mostrar puntos en un campo de texto. */
function enmascarable(): boolean {
  return typeof CSS !== 'undefined' && CSS.supports('-webkit-text-security', 'disc');
}

function ClavesAnteriores({ filas }: { filas: ListadoClaves['anteriores'] }) {
  return (
    <details className="text-sm">
      <summary className={`min-h-11 cursor-pointer py-2 font-medium text-neutral-900 ${FOCO}`}>
        Claves anteriores ({filas.length})
      </summary>
      <div className="mt-2">
        <Tabla titulo="Claves anteriores, ya borradas">
          <Encabezado>
            <th scope="col" className={TH}>
              Proveedor
            </th>
            <th scope="col" className={TH}>
              Terminaba en
            </th>
            <th scope="col" className={TH}>
              Guardada por
            </th>
            <th scope="col" className={TH}>
              Guardada el
            </th>
            <th scope="col" className={TH}>
              Quitada el
            </th>
          </Encabezado>
          <tbody>
            {filas.map((fila) => (
              <tr key={fila.id} className={FILA}>
                <th scope="row" className={`${TD} font-medium`}>
                  {NOMBRE_PROVEEDOR[fila.proveedor]}
                </th>
                <td className={`${TD} font-mono`}>{fila.last4}</td>
                <td className={TD}>{fila.creadaPor}</td>
                <td className={TD}>{fechaHora(fila.createdAt)}</td>
                <td className={TD}>{fechaHora(fila.quitadaEn)}</td>
              </tr>
            ))}
          </tbody>
        </Tabla>
      </div>
    </details>
  );
}

function Agentes({
  consulta,
}: {
  consulta: ReturnType<typeof useConsulta<{ filas: FilaAgente[] }>>;
}) {
  const { datos, error, recargar, cargando } = consulta;
  return (
    <section aria-labelledby="titulo-agentes" className="flex flex-col gap-3">
      <h2 id="titulo-agentes" className="text-lg font-semibold text-neutral-900">
        Agentes
      </h2>
      <p className="text-sm text-neutral-700">
        Cada agente usa el proveedor y el modelo que se elija en la página de cada agente, y la
        versión activa de su prompt.
      </p>
      {error ? (
        <ErrorCarga mensaje={error} alReintentar={recargar} desactualizado={datos !== null} />
      ) : null}
      {datos === null ? (
        error ? null : (
          <p role="status" className="text-neutral-700">
            Cargando agentes…
          </p>
        )
      ) : (
        <Tabla titulo="Agentes de IA" ocupada={cargando}>
          <Encabezado>
            <th scope="col" className={TH}>
              Agente
            </th>
            <th scope="col" className={TH}>
              Qué hace
            </th>
            <th scope="col" className={TH}>
              Proveedor y modelo
            </th>
            <th scope="col" className={TH}>
              Temperatura
            </th>
            <th scope="col" className={TH}>
              Tope de tokens
            </th>
            <th scope="col" className={TH}>
              Prompt activo
            </th>
          </Encabezado>
          <tbody>
            {datos.filas.map((fila) => (
              <tr key={fila.agente} className={FILA}>
                <th scope="row" className={`${TD} font-medium`}>
                  <Link href={`/ia/${segmento(fila.agente)}`} className={ENLACE}>
                    {AGENTE[fila.agente].nombre}
                  </Link>
                </th>
                <td className={`${TD} max-w-xs text-neutral-700`}>{AGENTE[fila.agente].tarea}</td>
                <td className={TD}>
                  {fila.config ? (
                    <>
                      {NOMBRE_PROVEEDOR[fila.config.proveedor]} ·{' '}
                      <span className="font-mono break-words">{fila.config.modelo}</span>
                      {fila.config.proveedorRespaldo && fila.config.modeloRespaldo ? (
                        <p className="mt-1 text-sm text-neutral-700">
                          Respaldo: {NOMBRE_PROVEEDOR[fila.config.proveedorRespaldo]} ·{' '}
                          <span className="font-mono break-words">
                            {fila.config.modeloRespaldo}
                          </span>
                        </p>
                      ) : null}
                      {fila.proveedorConClave ? null : (
                        <p className="mt-1">
                          <Etiqueta tono="alerta">Sin clave del proveedor</Etiqueta>
                        </p>
                      )}
                    </>
                  ) : (
                    <span className="text-neutral-700">Sin configurar</span>
                  )}
                </td>
                <td className={TD}>
                  {fila.config ? (
                    textoTemperatura(fila.config.temperatura)
                  ) : (
                    <SinDato texto="Sin configurar" />
                  )}
                </td>
                <td className={TD}>
                  {fila.config ? (
                    fila.config.maxTokens.toLocaleString('es-CO')
                  ) : (
                    <SinDato texto="Sin configurar" />
                  )}
                </td>
                <td className={TD}>
                  {fila.promptActivo ? (
                    `Versión ${fila.promptActivo.version}`
                  ) : (
                    <span className="text-neutral-700">Sin prompt activo</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Tabla>
      )}
    </section>
  );
}
