'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { CodigosRecuperacion } from '../../componentes/codigos-recuperacion';
import { CodigoQr } from '../../componentes/qr';
import { Turnstile } from '../../componentes/turnstile';
import { Aviso, Boton, Campo, RegionMensaje, Tarjeta } from '../../componentes/ui';
import { esError, mensajeDe, pedirApi } from '../../lib/api';
import {
  esCodigoRecuperacionValido,
  esTotpValido,
  MAX_CONTRASENA,
  normalizarTotp,
  type RespuestaActivar,
  type RespuestaEnrolar,
  type RespuestaLogin,
  type RespuestaRecuperacion,
  type RespuestaSegundoPaso,
} from '../../lib/contrato';
import type { MotivoSalida } from '../../lib/sesion';

type Paso =
  | { tipo: 'credenciales' }
  | { tipo: 'totp'; modo: 'app' | 'recuperacion' }
  | { tipo: 'enrolar'; datos: RespuestaEnrolar | null }
  | { tipo: 'codigos'; codigos: string[] }
  | { tipo: 'recuperacion_usada'; restantes: number };

const MOTIVOS: Record<MotivoSalida, string> = {
  vencida:
    'Su sesión terminó, por inactividad (30 minutos) o porque pasaron 8 horas. Vuelva a entrar.',
  cerrada: 'Salió del panel.',
  todas: 'Cerró la sesión en todos los equipos.',
};

const VENCIO_SEGUNDO_PASO =
  'Pasaron más de 10 minutos desde que escribió la contraseña. Vuelva a empezar.';

/** Agrupa el secreto de 4 en 4 para escribirlo a mano sin perderse. */
function agrupar(secreto: string): string {
  return (secreto.match(/.{1,4}/g) ?? []).join(' ');
}

/**
 * Login del panel en dos pasos (docs/03 §11): correo + contraseña + Turnstile, y luego el
 * código de la app autenticadora, un código de recuperación o, la primera vez, el enrolamiento.
 * Si se recarga en el segundo paso, se vuelve a empezar: el token CSRF solo vive en memoria.
 */
export function FormularioIngreso({
  claveSitio,
  motivo,
}: {
  claveSitio: string;
  motivo: MotivoSalida | null;
}) {
  const router = useRouter();
  const csrf = useRef<string | null>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const enviandoRef = useRef(false);
  const [paso, setPaso] = useState<Paso>({ tipo: 'credenciales' });
  const [enviando, setEnviando] = useState(false);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(motivo ? MOTIVOS[motivo] : null);

  const [correo, setCorreo] = useState('');
  const [contrasena, setContrasena] = useState('');
  const [tokenTurnstile, setTokenTurnstile] = useState<string | null>(null);
  const [reinicioTurnstile, setReinicioTurnstile] = useState(0);
  const [turnstileSinCargar, setTurnstileSinCargar] = useState(false);
  const [codigo, setCodigo] = useState('');
  const [errorCampo, setErrorCampo] = useState<string | null>(null);

  // Al cambiar de paso, el foco va al título: el lector de pantalla anuncia dónde está.
  const tipoPaso = paso.tipo;
  const modoTotp = paso.tipo === 'totp' ? paso.modo : null;
  const primerRender = useRef(true);
  useEffect(() => {
    if (primerRender.current) {
      primerRender.current = false;
      return;
    }
    titulo.current?.focus();
  }, [tipoPaso, modoTotp]);

  /** Evita el doble envío: la API cuenta cada intento, también el repetido. */
  async function conEnvio(tarea: () => Promise<void>) {
    if (enviandoRef.current) return;
    enviandoRef.current = true;
    setEnviando(true);
    setMensaje(null);
    try {
      await tarea();
    } finally {
      enviandoRef.current = false;
      setEnviando(false);
    }
  }

  function volverAEmpezar(texto: string | null) {
    const anterior = csrf.current;
    csrf.current = null;
    // Cierra la sesión pendiente, si la hay; si falla, vence sola en 10 minutos.
    if (anterior)
      void pedirApi('auth/logout', { metodo: 'POST', csrf: anterior }).catch(() => undefined);
    setCodigo('');
    setContrasena('');
    setErrorCampo(null);
    setMensaje(texto);
    setReinicioTurnstile((n) => n + 1);
    setPaso({ tipo: 'credenciales' });
  }

  function entrar() {
    csrf.current = null;
    router.replace('/');
  }

  async function enviarCredenciales(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    setAviso(null);
    if (!tokenTurnstile) {
      setMensaje(
        turnstileSinCargar
          ? 'No cargó la verificación de seguridad. Revise su conexión o desactive el bloqueador de contenido y recargue la página.'
          : 'Espere a que termine la verificación de seguridad (el recuadro de Cloudflare).',
      );
      return;
    }
    await conEnvio(async () => {
      try {
        const respuesta = await pedirApi<RespuestaLogin>('auth/login', {
          cuerpo: { correo, contrasena, turnstile: tokenTurnstile },
        });
        csrf.current = respuesta.csrf;
        setContrasena('');
        setCodigo('');
        setPaso(
          respuesta.siguientePaso === 'totp'
            ? { tipo: 'totp', modo: 'app' }
            : { tipo: 'enrolar', datos: null },
        );
      } catch (error) {
        setMensaje(mensajeDe(error));
        setContrasena('');
      } finally {
        // Cada token de Turnstile sirve una sola vez.
        setReinicioTurnstile((n) => n + 1);
      }
    });
  }

  async function enviarSegundoPaso(
    evento: FormEvent<HTMLFormElement>,
    modo: 'app' | 'recuperacion',
  ) {
    evento.preventDefault();
    const valido = modo === 'app' ? esTotpValido(codigo) : esCodigoRecuperacionValido(codigo);
    if (!valido) {
      setErrorCampo(
        modo === 'app'
          ? 'Escriba los 6 dígitos que muestra su app autenticadora.'
          : 'Un código de recuperación tiene 16 letras y números, como ABCD-EFGH-IJKL-MNOP.',
      );
      return;
    }
    setErrorCampo(null);
    await conEnvio(async () => {
      try {
        if (modo === 'app') {
          await pedirApi<RespuestaSegundoPaso>('auth/totp', {
            cuerpo: { codigo: normalizarTotp(codigo) },
            csrf: csrf.current,
          });
          entrar();
        } else {
          const respuesta = await pedirApi<RespuestaRecuperacion>('auth/recuperacion', {
            cuerpo: { codigo: codigo.trim() },
            csrf: csrf.current,
          });
          csrf.current = null;
          setPaso({ tipo: 'recuperacion_usada', restantes: respuesta.codigosRestantes });
        }
      } catch (error) {
        if (esError(error, 'no_autenticado')) return volverAEmpezar(VENCIO_SEGUNDO_PASO);
        setMensaje(mensajeDe(error));
        setCodigo('');
      }
    });
  }

  // Primera vez: se pide el secreto al entrar al paso (una sola vez por sesión pendiente).
  const pidiendoSecreto = useRef(false);
  useEffect(() => {
    if (paso.tipo !== 'enrolar' || paso.datos !== null || pidiendoSecreto.current) return;
    pidiendoSecreto.current = true;
    pedirApi<RespuestaEnrolar>('auth/totp/enrolar', { metodo: 'POST', csrf: csrf.current })
      .then((datos) => setPaso({ tipo: 'enrolar', datos }))
      .catch((error: unknown) => {
        if (esError(error, 'totp_ya_activo')) {
          setPaso({ tipo: 'totp', modo: 'app' });
        } else if (esError(error, 'no_autenticado')) {
          volverAEmpezar(VENCIO_SEGUNDO_PASO);
        } else {
          volverAEmpezar(mensajeDe(error));
        }
      })
      .finally(() => {
        pidiendoSecreto.current = false;
      });
  }, [paso]);

  async function activar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (!esTotpValido(codigo)) {
      setErrorCampo('Escriba los 6 dígitos que muestra su app autenticadora.');
      return;
    }
    setErrorCampo(null);
    await conEnvio(async () => {
      try {
        const respuesta = await pedirApi<RespuestaActivar>('auth/totp/activar', {
          cuerpo: { codigo: normalizarTotp(codigo) },
          csrf: csrf.current,
        });
        csrf.current = null;
        setCodigo('');
        setPaso({ tipo: 'codigos', codigos: respuesta.codigosRecuperacion });
      } catch (error) {
        if (esError(error, 'no_autenticado')) return volverAEmpezar(VENCIO_SEGUNDO_PASO);
        setMensaje(mensajeDe(error));
        setCodigo('');
      }
    });
  }

  const encabezado = (texto: string, detalle?: ReactNode) => (
    <div className="flex flex-col gap-1">
      <h2
        ref={titulo}
        tabIndex={-1}
        className="text-xl font-semibold text-neutral-900 outline-none"
      >
        {texto}
      </h2>
      {detalle ? <div className="text-sm text-neutral-700">{detalle}</div> : null}
    </div>
  );

  return (
    <Tarjeta className="flex flex-col gap-5">
      {aviso ? <Aviso tono="info">{aviso}</Aviso> : null}

      {paso.tipo === 'credenciales' ? (
        <form
          onSubmit={(e) => void enviarCredenciales(e)}
          noValidate
          className="flex flex-col gap-4"
        >
          {encabezado('Ingresar')}
          <RegionMensaje mensaje={mensaje} />
          <Campo
            etiqueta="Correo"
            type="email"
            name="correo"
            autoComplete="username"
            spellCheck={false}
            required
            maxLength={254}
            value={correo}
            onChange={(e) => setCorreo(e.target.value)}
            disabled={enviando}
          />
          <Campo
            etiqueta="Contraseña"
            type="password"
            name="contrasena"
            autoComplete="current-password"
            required
            maxLength={MAX_CONTRASENA}
            value={contrasena}
            onChange={(e) => setContrasena(e.target.value)}
            disabled={enviando}
          />
          <div className="flex flex-col gap-1.5">
            <p className="text-sm font-medium text-neutral-900">Verificación de seguridad</p>
            <Turnstile
              claveSitio={claveSitio}
              accion="admin-login"
              alCambiar={setTokenTurnstile}
              alFallarCarga={() => setTurnstileSinCargar(true)}
              reinicio={reinicioTurnstile}
            />
          </div>
          <Boton
            type="submit"
            ocupado={enviando}
            textoOcupado="Verificando…"
            disabled={!correo || !contrasena}
            ancho
          >
            Continuar
          </Boton>
        </form>
      ) : null}

      {paso.tipo === 'totp' ? (
        <form
          onSubmit={(e) => void enviarSegundoPaso(e, paso.modo)}
          noValidate
          className="flex flex-col gap-4"
        >
          {paso.modo === 'app'
            ? encabezado(
                'Código de la app',
                'Abra su app autenticadora y escriba el código de 6 dígitos del panel de Interoffice.',
              )
            : encabezado(
                'Código de recuperación',
                'Escriba uno de los códigos que guardó al configurar la app. Cada código sirve una sola vez.',
              )}
          <RegionMensaje mensaje={mensaje} />
          {paso.modo === 'app' ? (
            <Campo
              key="app"
              etiqueta="Código de 6 dígitos"
              name="codigo"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9 ]*"
              required
              maxLength={7}
              value={codigo}
              onChange={(e) => setCodigo(e.target.value)}
              error={errorCampo}
              disabled={enviando}
            />
          ) : (
            <Campo
              key="recuperacion"
              etiqueta="Código de recuperación"
              name="codigo"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              required
              maxLength={40}
              value={codigo}
              onChange={(e) => setCodigo(e.target.value)}
              error={errorCampo}
              disabled={enviando}
            />
          )}
          <Boton
            type="submit"
            ocupado={enviando}
            textoOcupado="Verificando…"
            disabled={!codigo}
            ancho
          >
            Entrar
          </Boton>
          <div className="flex flex-wrap justify-between gap-2 text-sm">
            <Boton
              variante="enlace"
              disabled={enviando}
              onClick={() => {
                setCodigo('');
                setErrorCampo(null);
                setMensaje(null);
                setPaso({ tipo: 'totp', modo: paso.modo === 'app' ? 'recuperacion' : 'app' });
              }}
            >
              {paso.modo === 'app'
                ? 'No tengo el teléfono: usar un código de recuperación'
                : 'Usar la app autenticadora'}
            </Boton>
            <Boton variante="enlace" disabled={enviando} onClick={() => volverAEmpezar(null)}>
              Volver
            </Boton>
          </div>
        </form>
      ) : null}

      {paso.tipo === 'enrolar' ? (
        <form onSubmit={(e) => void activar(e)} noValidate className="flex flex-col gap-4">
          {encabezado(
            'Configure la app autenticadora',
            'Es su primer ingreso: el panel pide un código de una app autenticadora (por ejemplo, Google Authenticator, Microsoft Authenticator o Aegis) en cada ingreso.',
          )}
          <RegionMensaje mensaje={mensaje} />
          {paso.datos ? (
            <>
              <ol className="flex list-decimal flex-col gap-3 pl-5 text-base text-neutral-900">
                <li>
                  En la app, agregue una cuenta y escanee este código:
                  <div className="mt-3 flex justify-center">
                    <CodigoQr
                      texto={paso.datos.uri}
                      etiqueta="Código QR para la app autenticadora"
                    />
                  </div>
                </li>
                <li>
                  Si no puede escanearlo, escriba esta clave en la app (tipo «basada en tiempo»):
                  <p className="mt-2 rounded-md bg-neutral-100 px-3 py-2 font-mono text-base tracking-wider break-all">
                    {agrupar(paso.datos.secreto)}
                  </p>
                </li>
                <li>Escriba el código de 6 dígitos que muestra la app.</li>
              </ol>
              <Campo
                etiqueta="Código de 6 dígitos"
                name="codigo"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9 ]*"
                required
                maxLength={7}
                value={codigo}
                onChange={(e) => setCodigo(e.target.value)}
                error={errorCampo}
                disabled={enviando}
              />
              <Boton
                type="submit"
                ocupado={enviando}
                textoOcupado="Activando…"
                disabled={!codigo}
                ancho
              >
                Activar
              </Boton>
            </>
          ) : (
            <p role="status" className="text-neutral-700">
              Preparando la clave…
            </p>
          )}
          <Boton variante="enlace" disabled={enviando} onClick={() => volverAEmpezar(null)}>
            Volver
          </Boton>
        </form>
      ) : null}

      {paso.tipo === 'codigos' ? (
        <div className="flex flex-col gap-4">
          {encabezado('Guarde sus códigos de recuperación', 'La app quedó configurada.')}
          <CodigosRecuperacion
            codigos={paso.codigos}
            alContinuar={entrar}
            textoContinuar="Entrar al panel"
          />
        </div>
      ) : null}

      {paso.tipo === 'recuperacion_usada' ? (
        <div className="flex flex-col gap-4">
          {encabezado('Entró con un código de recuperación')}
          <Aviso tono={paso.restantes <= 3 ? 'advertencia' : 'info'}>
            {paso.restantes === 1 ? 'Le queda 1 código.' : `Le quedan ${paso.restantes} códigos.`}{' '}
            Si perdió el teléfono, pida que le restablezcan el acceso para configurar la app de
            nuevo. Puede generar códigos nuevos en «Mi cuenta».
          </Aviso>
          <Boton onClick={entrar} ancho>
            Entrar al panel
          </Boton>
        </div>
      ) : null}
    </Tarjeta>
  );
}
