'use client';

import { type FormEvent, useRef, useState } from 'react';
import { CodigosRecuperacion } from '../../../componentes/codigos-recuperacion';
import { Aviso, Boton, Campo, RegionMensaje, Tarjeta } from '../../../componentes/ui';
import { ErrorPanel, esError, mensajeDe, REAUTENTICACION_CANCELADA } from '../../../lib/api';
import {
  largoContrasena,
  MAX_CONTRASENA,
  MIN_CONTRASENA,
  type RespuestaCodigos,
} from '../../../lib/contrato';
import { useSesion } from '../../../lib/sesion';

/** Mensaje de un error de la cuenta; la reautenticación cancelada no es una falla. */
function mensajeCuenta(error: unknown): { texto: string; tono: 'error' | 'info' } {
  if (esError(error, REAUTENTICACION_CANCELADA)) return { texto: error.message, tono: 'info' };
  return { texto: mensajeDe(error), tono: 'error' };
}

function CambioContrasena() {
  const { pedir } = useSesion();
  const [actual, setActual] = useState('');
  const [nueva, setNueva] = useState('');
  const [confirmacion, setConfirmacion] = useState('');
  const [errores, setErrores] = useState<{ nueva?: string; confirmacion?: string }>({});
  const [resultado, setResultado] = useState<{
    texto: string;
    tono: 'error' | 'info' | 'exito';
  } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const enviandoRef = useRef(false);

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviandoRef.current) return;
    const nuevosErrores: typeof errores = {};
    if (largoContrasena(nueva) < MIN_CONTRASENA) {
      nuevosErrores.nueva = `Debe tener al menos ${MIN_CONTRASENA} caracteres.`;
    } else if (nueva === actual) {
      nuevosErrores.nueva = 'Debe ser distinta de la actual.';
    }
    if (confirmacion !== nueva) nuevosErrores.confirmacion = 'No coincide con la contraseña nueva.';
    setErrores(nuevosErrores);
    if (Object.keys(nuevosErrores).length > 0) return;

    enviandoRef.current = true;
    setEnviando(true);
    setResultado(null);
    try {
      await pedir<void>('cuenta/contrasena', { cuerpo: { actual, nueva } });
      setActual('');
      setNueva('');
      setConfirmacion('');
      setResultado({
        texto: 'Contraseña cambiada. Se cerraron sus sesiones en los demás equipos.',
        tono: 'exito',
      });
    } catch (error) {
      if (error instanceof ErrorPanel && error.codigo === 'credenciales_invalidas') {
        setActual('');
        setResultado({ texto: 'La contraseña actual no es correcta.', tono: 'error' });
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
        equipos.
      </p>
      <form
        onSubmit={(e) => void enviar(e)}
        noValidate
        className="mt-4 flex max-w-md flex-col gap-4"
      >
        <RegionMensaje mensaje={resultado?.texto ?? null} tono={resultado?.tono ?? 'error'} />
        <Campo
          etiqueta="Contraseña actual"
          type="password"
          name="actual"
          autoComplete="current-password"
          required
          maxLength={MAX_CONTRASENA}
          value={actual}
          onChange={(e) => setActual(e.target.value)}
          disabled={enviando}
        />
        <Campo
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
          disabled={enviando}
        />
        <Campo
          etiqueta="Repita la contraseña nueva"
          type="password"
          name="confirmacion"
          autoComplete="new-password"
          required
          maxLength={MAX_CONTRASENA}
          error={errores.confirmacion ?? null}
          value={confirmacion}
          onChange={(e) => setConfirmacion(e.target.value)}
          disabled={enviando}
        />
        <div>
          <Boton
            type="submit"
            ocupado={enviando}
            textoOcupado="Guardando…"
            disabled={!actual || !nueva || !confirmacion}
          >
            Cambiar la contraseña
          </Boton>
        </div>
      </form>
    </Tarjeta>
  );
}

function CodigosNuevos() {
  const { pedir } = useSesion();
  const [codigos, setCodigos] = useState<string[] | null>(null);
  const [resultado, setResultado] = useState<{
    texto: string;
    tono: 'error' | 'info' | 'exito';
  } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const enviandoRef = useRef(false);

  async function generar() {
    if (enviandoRef.current) return;
    enviandoRef.current = true;
    setEnviando(true);
    setResultado(null);
    try {
      const respuesta = await pedir<RespuestaCodigos>('cuenta/codigos-recuperacion', {
        metodo: 'POST',
      });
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
            alContinuar={() => {
              setCodigos(null);
              setResultado({ texto: 'Códigos nuevos guardados.', tono: 'exito' });
            }}
          />
        ) : (
          <div>
            <Boton
              variante="secundario"
              onClick={() => void generar()}
              ocupado={enviando}
              textoOcupado="Generando…"
            >
              Generar códigos nuevos
            </Boton>
          </div>
        )}
      </div>
    </Tarjeta>
  );
}

function Sesiones() {
  const { salir } = useSesion();
  const [confirmando, setConfirmando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<{ texto: string; tono: 'error' | 'info' } | null>(
    null,
  );

  async function cerrarTodas() {
    setEnviando(true);
    setResultado(null);
    try {
      await salir(true);
    } catch (error) {
      setResultado(mensajeCuenta(error));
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
                variante="secundario"
                onClick={() => setConfirmando(false)}
                disabled={enviando}
              >
                Cancelar
              </Boton>
            </div>
          </Aviso>
        ) : (
          <div>
            <Boton variante="secundario" onClick={() => setConfirmando(true)}>
              Cerrar la sesión en todos los equipos
            </Boton>
          </div>
        )}
      </div>
    </Tarjeta>
  );
}

export default function PaginaCuenta() {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold text-neutral-900">Mi cuenta</h1>
      <CambioContrasena />
      <CodigosNuevos />
      <Sesiones />
    </div>
  );
}
