'use client';

import Link from 'next/link';
import { type FormEvent, useRef, useState } from 'react';
import {
  ENLACE,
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
import { segmento } from '../../../lib/api';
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
      </div>
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />
      <Claves consulta={claves} alCambiar={alCambiarClave} />
      <Agentes consulta={agentes} />
    </div>
  );
}

function Claves({
  consulta,
  alCambiar,
}: {
  consulta: ReturnType<typeof useConsulta<ListadoClaves>>;
  alCambiar: (texto: string) => void;
}) {
  const { datos, error, recargar } = consulta;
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
            <ul className="flex flex-col divide-y divide-neutral-200">
              {PROVEEDORES.map((proveedor) => (
                <ClaveProveedor
                  key={proveedor}
                  proveedor={proveedor}
                  activa={datos.activas.find((c) => c.proveedor === proveedor) ?? null}
                  alCambiar={alCambiar}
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
}: {
  proveedor: Proveedor;
  activa: ClaveIA | null;
  alCambiar: (texto: string) => void;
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
        alCambiar(`Clave de ${nombre} guardada. Termina en ${guardada.last4}.`);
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
        alCambiar(`Clave de ${nombre} quitada.`);
      } catch (error) {
        setMensaje(resultadoDeError(error));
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
                <Etiqueta tono="bien">Activa</Etiqueta> Termina en{' '}
                <span className="font-mono">{activa.last4}</span> · guardada por {activa.creadaPor}{' '}
                el {fechaHora(activa.createdAt)}
              </>
            ) : (
              <Etiqueta tono="apagado">Sin clave</Etiqueta>
            )}
          </p>
        </div>
        {abierto === null ? (
          <div className="flex flex-wrap gap-3">
            <Boton
              ref={botonAbrir}
              variante="secundario"
              aria-describedby={idTitulo}
              onClick={() => {
                setMensaje(null);
                setAbierto('formulario');
              }}
            >
              {activa ? 'Cambiar clave' : 'Guardar clave'}
            </Boton>
            {activa ? (
              <Boton
                ref={botonQuitar}
                variante="secundario"
                aria-describedby={idTitulo}
                onClick={() => {
                  setMensaje(null);
                  setAbierto('quitar');
                }}
              >
                Quitar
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
            type="password"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            value={clave}
            onChange={(e) => setClave(e.target.value)}
            error={errorCampo}
            ayuda={
              activa
                ? `Reemplaza la que termina en ${activa.last4}; la anterior se borra.`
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
            no podrán usarlo hasta que guarde otra.
          </p>
        </Confirmacion>
      ) : null}
    </li>
  );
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
        Cada agente usa el proveedor y el modelo que elija aquí, y la versión activa de su prompt.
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
                  <p className="mt-0.5 font-normal text-neutral-700">{AGENTE[fila.agente].tarea}</p>
                </th>
                <td className={TD}>
                  {fila.config ? (
                    <>
                      {NOMBRE_PROVEEDOR[fila.config.proveedor]} ·{' '}
                      <span className="font-mono">{fila.config.modelo}</span>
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
