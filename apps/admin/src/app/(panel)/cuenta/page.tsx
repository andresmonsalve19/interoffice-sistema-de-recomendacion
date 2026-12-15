'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import { CodigosRecuperacion } from '../../../componentes/codigos-recuperacion';
import { Aviso, Boton, Campo, RegionMensaje, Tarjeta } from '../../../componentes/ui';
import { fechaHora } from '../../../lib/catalogo';
import { useConsulta } from '../../../lib/datos';
import { esError, mensajeDe, REAUTENTICACION_CANCELADA } from '../../../lib/api';
import {
  largoContrasena,
  MAX_CONTRASENA,
  MIN_CONTRASENA,
  type RespuestaCodigos,
  type SesionAbierta,
} from '../../../lib/contrato';
import { useSesion } from '../../../lib/sesion';
import { describirNavegador } from '../../../lib/sesiones';

type Resultado = { texto: string; tono: 'error' | 'info' | 'exito' };

const MENSAJE_ACTUAL_ERRADA =
  'La contraseña actual no es correcta. Si se equivoca varias veces, la sesión se cierra por seguridad.';

/** Mensaje de un error de la cuenta; la reautenticación cancelada no es una falla. */
function mensajeCuenta(error: unknown): Resultado {
  if (esError(error, REAUTENTICACION_CANCELADA)) return { texto: error.message, tono: 'info' };
  return { texto: mensajeDe(error), tono: 'error' };
}

function CambioContrasena({ alCambiar }: { alCambiar: () => void }) {
  const { pedir } = useSesion();
  const campoActual = useRef<HTMLInputElement>(null);
  const campoNueva = useRef<HTMLInputElement>(null);
  const campoConfirmacion = useRef<HTMLInputElement>(null);
  const [actual, setActual] = useState('');
  const [nueva, setNueva] = useState('');
  const [confirmacion, setConfirmacion] = useState('');
  const [errores, setErrores] = useState<{
    actual?: string;
    nueva?: string;
    confirmacion?: string;
  }>({});
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [enviando, setEnviando] = useState(false);
  const enviandoRef = useRef(false);

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviandoRef.current) return;
    const nuevosErrores: typeof errores = {};
    if (actual.length === 0) nuevosErrores.actual = 'Escriba su contraseña actual.';
    if (largoContrasena(nueva) < MIN_CONTRASENA) {
      nuevosErrores.nueva = `Debe tener al menos ${MIN_CONTRASENA} caracteres.`;
    } else if (nueva === actual) {
      nuevosErrores.nueva = 'Debe ser distinta de la actual.';
    }
    if (confirmacion !== nueva) nuevosErrores.confirmacion = 'No coincide con la contraseña nueva.';
    setErrores(nuevosErrores);
    if (nuevosErrores.actual || nuevosErrores.nueva || nuevosErrores.confirmacion) {
      // El foco va al primer campo con error (WCAG 3.3.1).
      (nuevosErrores.actual
        ? campoActual
        : nuevosErrores.nueva
          ? campoNueva
          : campoConfirmacion
      ).current?.focus();
      return;
    }

    enviandoRef.current = true;
    setEnviando(true);
    setResultado(null);
    try {
      await pedir<void>('cuenta/contrasena', {
        cuerpo: { actual, nueva },
        accion: 'cambiar la contraseña',
      });
      setActual('');
      setNueva('');
      setConfirmacion('');
      setResultado({
        texto: 'Contraseña cambiada. Se cerraron sus sesiones en los demás equipos.',
        tono: 'exito',
      });
      // Las demás sesiones se cerraron: la lista de sesiones abiertas se pide de nuevo.
      alCambiar();
    } catch (error) {
      if (esError(error, 'credenciales_invalidas')) {
        // Tras la reautenticación, la única causa es la contraseña actual errada. El mensaje
        // genérico de la API habla de correo y código, que aquí no se piden.
        setActual('');
        setErrores({ actual: MENSAJE_ACTUAL_ERRADA });
        campoActual.current?.focus();
      } else if (
        esError(error, 'contrasena_adivinable') ||
        esError(error, 'contrasena_filtrada') ||
        esError(error, 'contrasena_repetida')
      ) {
        // El problema es la contraseña nueva: el mensaje de la API va junto a ese campo.
        setErrores({ nueva: error.message });
        campoNueva.current?.focus();
      } else {
        setResultado(mensajeCuenta(error));
      }
    } finally {
      enviandoRef.current = false;
      setEnviando(false);
    }
  }

  return (
    <Tarjeta>
      <h2 className="text-lg font-semibold text-neutral-900">Contraseña</h2>
      <p className="mt-1 text-sm text-neutral-700">
        Al guardarla se le pedirá confirmar su identidad, y se cerrarán sus sesiones en los demás
        equipos. Si escribe mal la contraseña actual varias veces, la sesión se cierra por
        seguridad.
      </p>
      <form
        method="post"
        onSubmit={(e) => void enviar(e)}
        noValidate
        className="mt-4 flex max-w-md flex-col gap-4"
      >
        <RegionMensaje mensaje={resultado?.texto ?? null} tono={resultado?.tono ?? 'error'} />
        <Campo
          ref={campoActual}
          etiqueta="Contraseña actual"
          type="password"
          name="actual"
          autoComplete="current-password"
          required
          maxLength={MAX_CONTRASENA}
          error={errores.actual ?? null}
          value={actual}
          onChange={(e) => setActual(e.target.value)}
          readOnly={enviando}
        />
        <Campo
          ref={campoNueva}
          etiqueta="Contraseña nueva"
          type="password"
          name="nueva"
          autoComplete="new-password"
          required
          maxLength={MAX_CONTRASENA}
          ayuda={`Al menos ${MIN_CONTRASENA} caracteres. Una frase larga es más segura y fácil de recordar.`}
          error={errores.nueva ?? null}
          value={nueva}
          onChange={(e) => setNueva(e.target.value)}
          readOnly={enviando}
        />
        <Campo
          ref={campoConfirmacion}
          etiqueta="Repita la contraseña nueva"
          type="password"
          name="confirmacion"
          autoComplete="new-password"
          required
          maxLength={MAX_CONTRASENA}
          error={errores.confirmacion ?? null}
          value={confirmacion}
          onChange={(e) => setConfirmacion(e.target.value)}
          readOnly={enviando}
        />
        <div>
          <Boton type="submit" ocupado={enviando} textoOcupado="Guardando…">
            Cambiar la contraseña
          </Boton>
        </div>
      </form>
    </Tarjeta>
  );
}

function CodigosNuevos() {
  const { pedir } = useSesion();
  const botonGenerar = useRef<HTMLButtonElement>(null);
  const botonCancelar = useRef<HTMLButtonElement>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [codigos, setCodigos] = useState<string[] | null>(null);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [enviando, setEnviando] = useState(false);
  const enviandoRef = useRef(false);
  const volverFoco = useRef(false);

  // Mientras los códigos están en pantalla, salir de la página pide confirmación: no se
  // vuelven a mostrar.
  useEffect(() => {
    if (!codigos) return;
    const alSalir = (evento: BeforeUnloadEvent) => evento.preventDefault();
    window.addEventListener('beforeunload', alSalir);
    return () => window.removeEventListener('beforeunload', alSalir);
  }, [codigos]);

  // Al abrir la confirmación, el foco va a «Cancelar» (la opción segura); al cerrarla, o al
  // terminar con los códigos, vuelve a «Generar códigos nuevos».
  useEffect(() => {
    if (confirmando) {
      botonCancelar.current?.focus();
    } else if (!codigos && volverFoco.current) {
      volverFoco.current = false;
      botonGenerar.current?.focus();
    }
  }, [confirmando, codigos]);

  function cancelar() {
    if (enviandoRef.current) return;
    volverFoco.current = true;
    setConfirmando(false);
  }

  async function generar() {
    if (enviandoRef.current) return;
    enviandoRef.current = true;
    setEnviando(true);
    setResultado(null);
    try {
      const respuesta = await pedir<RespuestaCodigos>('cuenta/codigos-recuperacion', {
        metodo: 'POST',
        accion: 'generar códigos de recuperación nuevos',
      });
      setConfirmando(false);
      setCodigos(respuesta.codigosRecuperacion);
    } catch (error) {
      setResultado(mensajeCuenta(error));
    } finally {
      enviandoRef.current = false;
      setEnviando(false);
    }
  }

  return (
    <Tarjeta>
      <h2 className="text-lg font-semibold text-neutral-900">Códigos de recuperación</h2>
      <p className="mt-1 text-sm text-neutral-700">
        Sirven para entrar si no tiene la app autenticadora. Al generar códigos nuevos, los
        anteriores dejan de servir. Se le pedirá confirmar su identidad.
      </p>
      <div className="mt-4 flex max-w-xl flex-col gap-4">
        <RegionMensaje mensaje={resultado?.texto ?? null} tono={resultado?.tono ?? 'error'} />
        {codigos ? (
          <CodigosRecuperacion
            codigos={codigos}
            textoContinuar="Listo"
            reemplazaAnteriores
            alContinuar={() => {
              volverFoco.current = true;
              setCodigos(null);
              setResultado({ texto: 'Códigos nuevos guardados.', tono: 'exito' });
            }}
          />
        ) : confirmando ? (
          <Aviso tono="advertencia" titulo="¿Generar códigos nuevos?">
            <p>Los códigos anteriores dejan de servir en cuanto se generen los nuevos.</p>
            <div className="mt-3 flex flex-wrap gap-3">
              <Boton onClick={() => void generar()} ocupado={enviando} textoOcupado="Generando…">
                Sí, generar códigos nuevos
              </Boton>
              <Boton
                ref={botonCancelar}
                variante="secundario"
                onClick={cancelar}
                aria-disabled={enviando || undefined}
              >
                Cancelar
              </Boton>
            </div>
          </Aviso>
        ) : (
          <div>
            <Boton
              ref={botonGenerar}
              variante="secundario"
              onClick={() => {
                setResultado(null);
                setConfirmando(true);
              }}
            >
              Generar códigos nuevos
            </Boton>
          </div>
        )}
      </div>
    </Tarjeta>
  );
}

function SesionesAbiertas({ version }: { version: number }) {
  const { pedir } = useSesion();
  const consulta = useConsulta<{ sesiones: SesionAbierta[] }>('cuenta/sesiones');
  const sesiones = consulta.datos?.sesiones ?? null;
  const { recargar } = consulta;
  const primeraVersion = useRef(version);
  useEffect(() => {
    if (version !== primeraVersion.current) recargar();
  }, [version, recargar]);
  const titulo = useRef<HTMLHeadingElement>(null);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [cerrando, setCerrando] = useState<string | null>(null);
  const cerrandoRef = useRef(false);

  async function cerrar(sesion: SesionAbierta) {
    if (cerrandoRef.current) return;
    cerrandoRef.current = true;
    setCerrando(sesion.id);
    setResultado(null);
    let cerrada = false;
    try {
      await pedir<void>(`cuenta/sesiones/${encodeURIComponent(sesion.id)}/cerrar`, {
        metodo: 'POST',
        accion: 'cerrar la sesión de otro equipo',
      });
      cerrada = true;
      setResultado({ texto: 'Sesión cerrada.', tono: 'exito' });
    } catch (error) {
      setResultado(mensajeCuenta(error));
    } finally {
      cerrandoRef.current = false;
      setCerrando(null);
      // El botón desaparece con la fila: el foco vuelve al título de la sección. Si la sesión
      // sigue (canceló la confirmación o hubo un error), el foco se queda en su botón.
      if (cerrada) titulo.current?.focus();
      // La reautenticación rota la sesión actual: la lista se pide de nuevo.
      recargar();
    }
  }

  return (
    <Tarjeta>
      <h2
        ref={titulo}
        tabIndex={-1}
        className="text-lg font-semibold text-neutral-900 focus:outline-none"
      >
        Sesiones abiertas
      </h2>
      <p className="mt-1 text-sm text-neutral-700">
        Equipos donde entró a su cuenta y que siguen activos. Si no reconoce uno, ciérrelo y cambie
        la contraseña. Se le pedirá confirmar su identidad.
      </p>
      <div className="mt-4 flex flex-col gap-3">
        <RegionMensaje
          mensaje={resultado?.texto ?? consulta.error}
          tono={resultado?.tono ?? 'error'}
        />
        {sesiones === null ? (
          consulta.error ? null : (
            <p className="text-sm text-neutral-700">Cargando las sesiones…</p>
          )
        ) : (
          <ul className="flex flex-col divide-y divide-neutral-200">
            {sesiones.map((sesion) => (
              <li
                key={sesion.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div className="min-w-0">
                  <p className="font-medium text-neutral-900">
                    {describirNavegador(sesion.navegador)}
                    {sesion.actual ? (
                      <span className="ml-2 rounded bg-emerald-50 px-2 py-0.5 text-sm font-normal text-emerald-900">
                        Este equipo
                      </span>
                    ) : null}
                    {sesion.segundoFactor ? null : (
                      <span className="ml-2 rounded bg-amber-50 px-2 py-0.5 text-sm font-normal text-amber-900">
                        Sin el código de la app
                      </span>
                    )}
                  </p>
                  <p className="text-sm text-neutral-700">
                    IP {sesion.ip} · entró el {fechaHora(sesion.inicio)} · último uso el{' '}
                    {fechaHora(sesion.ultimoUso)}
                  </p>
                  {sesion.segundoFactor ? null : (
                    <p className="text-sm text-neutral-700">
                      Alguien escribió su contraseña y no ha puesto el código. Si no fue usted,
                      ciérrela y cambie la contraseña.
                    </p>
                  )}
                </div>
                {sesion.actual ? null : (
                  <Boton
                    variante="secundario"
                    onClick={() => void cerrar(sesion)}
                    ocupado={cerrando === sesion.id}
                    // Mientras se cierra una, las demás no responden (el clic se ignora en cerrar()).
                    aria-disabled={cerrando !== null || undefined}
                    textoOcupado="Cerrando…"
                    aria-label={`Cerrar la sesión de ${describirNavegador(sesion.navegador)}, IP ${sesion.ip}`}
                  >
                    Cerrar
                  </Boton>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Tarjeta>
  );
}

function Sesiones() {
  const { salir } = useSesion();
  const botonAbrir = useRef<HTMLButtonElement>(null);
  const botonCancelar = useRef<HTMLButtonElement>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const enviandoRef = useRef(false);
  const volverFoco = useRef(false);
  const [resultado, setResultado] = useState<Resultado | null>(null);

  useEffect(() => {
    if (confirmando) {
      botonCancelar.current?.focus();
    } else if (volverFoco.current) {
      volverFoco.current = false;
      botonAbrir.current?.focus();
    }
  }, [confirmando]);

  async function cerrarTodas() {
    if (enviandoRef.current) return;
    enviandoRef.current = true;
    setEnviando(true);
    setResultado(null);
    try {
      await salir(true);
      // Sale del panel: el botón queda ocupado hasta que cargue el login.
    } catch (error) {
      setResultado(mensajeCuenta(error));
      enviandoRef.current = false;
      setEnviando(false);
    }
  }

  return (
    <Tarjeta>
      <h2 className="text-lg font-semibold text-neutral-900">Sesiones</h2>
      <p className="mt-1 text-sm text-neutral-700">
        Si dejó el panel abierto en otro equipo o cree que alguien conoce su contraseña, cierre la
        sesión en todos los equipos, incluido este.
      </p>
      <div className="mt-4 flex flex-col gap-3">
        <RegionMensaje mensaje={resultado?.texto ?? null} tono={resultado?.tono ?? 'error'} />
        {confirmando ? (
          <Aviso tono="advertencia" titulo="¿Cerrar la sesión en todos los equipos?">
            <p>Tendrá que volver a entrar aquí también.</p>
            <div className="mt-3 flex flex-wrap gap-3">
              <Boton
                variante="peligro"
                onClick={() => void cerrarTodas()}
                ocupado={enviando}
                textoOcupado="Cerrando…"
              >
                Sí, cerrar todas
              </Boton>
              <Boton
                ref={botonCancelar}
                variante="secundario"
                aria-disabled={enviando || undefined}
                onClick={() => {
                  if (enviandoRef.current) return;
                  volverFoco.current = true;
                  setConfirmando(false);
                }}
              >
                Cancelar
              </Boton>
            </div>
          </Aviso>
        ) : (
          <div>
            <Boton
              ref={botonAbrir}
              variante="secundario"
              onClick={() => {
                setResultado(null);
                setConfirmando(true);
              }}
            >
              Cerrar la sesión en todos los equipos
            </Boton>
          </div>
        )}
      </div>
    </Tarjeta>
  );
}

export default function PaginaCuenta() {
  // Sube cuando cambia la contraseña (cierra las demás sesiones): la lista se pide de nuevo.
  const [versionSesiones, setVersionSesiones] = useState(0);
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold text-neutral-900">Mi cuenta</h1>
      <CambioContrasena alCambiar={() => setVersionSesiones((v) => v + 1)} />
      <CodigosNuevos />
      <SesionesAbiertas version={versionSesiones} />
      <Sesiones />
    </div>
  );
}
