'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { CodigosRecuperacion } from '../../componentes/codigos-recuperacion';
import { CodigoQr } from '../../componentes/qr';
import { type EstadoTurnstile, Turnstile } from '../../componentes/turnstile';
import { Aviso, Boton, Campo, RegionMensaje, Tarjeta } from '../../componentes/ui';
import { esError, mensajeDe, pedirApi } from '../../lib/api';
import {
  esCodigoRecuperacionValido,
  esTotpValido,
  largoContrasena,
  MAX_CONTRASENA,
  MIN_CONTRASENA,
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
  | { tipo: 'enrolar'; datos: RespuestaEnrolar | null; error: string | null }
  | { tipo: 'codigos'; codigos: string[] }
  | { tipo: 'recuperacion_usada'; restantes: number };

type Mensaje = { texto: string; tono: 'error' | 'info' };

/**
 * Textos neutros: el panel no sabe cuál de las causas fue (la API no lo dice, a propósito) y
 * no debe afirmar una que no fue.
 */
const MOTIVOS: Record<MotivoSalida, string> = {
  vencida:
    'Su sesión terminó: por inactividad (30 minutos), porque pasaron 8 horas, por intentos fallidos o porque se cerró desde otro equipo. Vuelva a entrar.',
  cerrada: 'Salió del panel.',
  todas: 'Cerró la sesión en todos los equipos.',
};

const VENCIO_SEGUNDO_PASO =
  'El ingreso se reinició: pasaron más de 10 minutos desde que escribió la contraseña, o hubo varios códigos errados. Vuelva a empezar.';

const TEXTO_TURNSTILE: Record<EstadoTurnstile, string> = {
  pendiente: 'Comprobando que no es un robot…',
  listo: 'Verificación lista.',
  vencido: 'La verificación venció y se está renovando. Si no se renueva, recargue la página.',
  error: 'La verificación falló. Recargue la página e intente de nuevo.',
  sin_cargar:
    'No cargó la verificación. Revise su conexión o desactive el bloqueador de contenido y recargue la página.',
};

const ERROR_TOTP = 'Escriba los 6 dígitos que muestra su app autenticadora.';
/** Rechazos de la contraseña nueva al activar: van en su campo (ASVS 6.4.1). */
const ERRORES_CONTRASENA_NUEVA = [
  'contrasena_repetida',
  'contrasena_adivinable',
  'contrasena_filtrada',
] as const;
const CORREO_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Agrupa el secreto de 4 en 4 para escribirlo a mano sin perderse. */
function agrupar(secreto: string): string {
  return (secreto.match(/.{1,4}/g) ?? []).join(' ');
}

/** Valor de un campo del formulario enviado: cubre el autocompletado que no avisa a React. */
function valorDe(evento: FormEvent<HTMLFormElement>, nombre: string): string {
  const valor = new FormData(evento.currentTarget).get(nombre);
  return typeof valor === 'string' ? valor : '';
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
  const idTituloTurnstile = useId();
  const csrf = useRef<string | null>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const campoCorreo = useRef<HTMLInputElement>(null);
  const campoContrasena = useRef<HTMLInputElement>(null);
  const campoCodigo = useRef<HTMLInputElement>(null);
  const campoNueva = useRef<HTMLInputElement>(null);
  const campoConfirmacion = useRef<HTMLInputElement>(null);
  const enviandoRef = useRef(false);
  /** Ya se entró: el botón queda ocupado hasta que cargue el panel. */
  const navegando = useRef(false);
  /** Cambia al volver a empezar: descarta respuestas de un intento anterior. */
  const epoca = useRef(0);
  const controlSecreto = useRef<AbortController | null>(null);

  const [paso, setPaso] = useState<Paso>({ tipo: 'credenciales' });
  const [enviando, setEnviando] = useState(false);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const [aviso, setAviso] = useState<string | null>(motivo ? MOTIVOS[motivo] : null);

  const [correo, setCorreo] = useState('');
  const [contrasena, setContrasena] = useState('');
  const [tokenTurnstile, setTokenTurnstile] = useState<string | null>(null);
  const [estadoTurnstile, setEstadoTurnstile] = useState<EstadoTurnstile>('pendiente');
  const [reinicioTurnstile, setReinicioTurnstile] = useState(0);
  const [codigo, setCodigo] = useState('');
  const [nueva, setNueva] = useState('');
  const [confirmacion, setConfirmacion] = useState('');
  const [errores, setErrores] = useState<{
    correo?: string;
    contrasena?: string;
    codigo?: string;
    nueva?: string;
    confirmacion?: string;
  }>({});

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

  useEffect(() => () => controlSecreto.current?.abort(), []);

  const error = (texto: string) => setMensaje({ texto, tono: 'error' });

  /** Evita el doble envío: la API cuenta cada intento, también el repetido. */
  async function conEnvio(tarea: () => Promise<void>) {
    if (enviandoRef.current) return;
    enviandoRef.current = true;
    setEnviando(true);
    setMensaje(null);
    try {
      await tarea();
    } finally {
      if (!navegando.current) {
        enviandoRef.current = false;
        setEnviando(false);
      }
    }
  }

  /** Una acción secundaria (volver, cambiar de modo) no corre mientras se envía. */
  function siLibre(accion: () => void) {
    if (!enviandoRef.current) accion();
  }

  function volverAEmpezar(texto: string | null) {
    epoca.current += 1;
    controlSecreto.current?.abort();
    const anterior = csrf.current;
    csrf.current = null;
    // Cierra la sesión pendiente, si la hay; si falla, vence sola en 10 minutos.
    if (anterior)
      void pedirApi('auth/logout', { metodo: 'POST', csrf: anterior }).catch(() => undefined);
    setCodigo('');
    setContrasena('');
    setNueva('');
    setConfirmacion('');
    setErrores({});
    setTokenTurnstile(null);
    setMensaje(texto ? { texto, tono: 'error' } : null);
    setReinicioTurnstile((n) => n + 1);
    setPaso({ tipo: 'credenciales' });
  }

  function entrar() {
    navegando.current = true;
    csrf.current = null;
    router.replace('/');
  }

  /** Primera vez: pide el secreto para la app. Se llama al llegar al paso y al reintentar. */
  function pedirSecreto(avisoNuevo?: string) {
    controlSecreto.current?.abort();
    const control = new AbortController();
    controlSecreto.current = control;
    const miEpoca = epoca.current;
    setCodigo('');
    setPaso({ tipo: 'enrolar', datos: null, error: null });
    pedirApi<RespuestaEnrolar>('auth/totp/enrolar', {
      metodo: 'POST',
      csrf: csrf.current,
      senal: control.signal,
    })
      .then((datos) => {
        if (control.signal.aborted || epoca.current !== miEpoca) return;
        setPaso({ tipo: 'enrolar', datos, error: null });
        if (avisoNuevo) setMensaje({ texto: avisoNuevo, tono: 'info' });
      })
      .catch((causa: unknown) => {
        if (control.signal.aborted || epoca.current !== miEpoca) return;
        if (esError(causa, 'totp_ya_activo')) {
          setPaso({ tipo: 'totp', modo: 'app' });
        } else if (esError(causa, 'no_autenticado')) {
          volverAEmpezar(VENCIO_SEGUNDO_PASO);
        } else {
          setPaso({ tipo: 'enrolar', datos: null, error: mensajeDe(causa) });
        }
      });
  }

  async function enviarCredenciales(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviandoRef.current) return;
    setAviso(null);
    const correoEnviado = valorDe(evento, 'correo').trim();
    const contrasenaEnviada = valorDe(evento, 'contrasena');
    const nuevos = {
      ...(correoEnviado === ''
        ? { correo: 'Escriba su correo.' }
        : CORREO_VALIDO.test(correoEnviado)
          ? {}
          : { correo: 'Escriba un correo válido, como nombre@empresa.com.' }),
      ...(contrasenaEnviada === '' ? { contrasena: 'Escriba su contraseña.' } : {}),
    };
    setErrores(nuevos);
    if (nuevos.correo || nuevos.contrasena) {
      setMensaje(null);
      (nuevos.correo ? campoCorreo : campoContrasena).current?.focus();
      return;
    }
    if (!tokenTurnstile) {
      error(
        estadoTurnstile === 'pendiente'
          ? 'Espere a que termine la verificación de seguridad (el recuadro de Cloudflare).'
          : TEXTO_TURNSTILE[estadoTurnstile],
      );
      return;
    }
    await conEnvio(async () => {
      try {
        const respuesta = await pedirApi<RespuestaLogin>('auth/login', {
          cuerpo: {
            correo: correoEnviado,
            contrasena: contrasenaEnviada,
            turnstile: tokenTurnstile,
          },
        });
        csrf.current = respuesta.csrf;
        setContrasena('');
        setCodigo('');
        if (respuesta.siguientePaso === 'totp') setPaso({ tipo: 'totp', modo: 'app' });
        else pedirSecreto();
      } catch (causa) {
        error(mensajeDe(causa));
        setContrasena('');
        campoContrasena.current?.focus();
      } finally {
        // Cada token de Turnstile sirve una sola vez.
        setTokenTurnstile(null);
        setReinicioTurnstile((n) => n + 1);
      }
    });
  }

  /** Error del código: si es del código, va en el campo; si no, en el mensaje general. */
  function errorDeCodigo(causa: unknown) {
    setCodigo('');
    if (esError(causa, 'credenciales_invalidas')) {
      setErrores({ codigo: mensajeDe(causa) });
    } else {
      error(mensajeDe(causa));
    }
    campoCodigo.current?.focus();
  }

  async function enviarSegundoPaso(
    evento: FormEvent<HTMLFormElement>,
    modo: 'app' | 'recuperacion',
  ) {
    evento.preventDefault();
    if (enviandoRef.current) return;
    const escrito = valorDe(evento, 'codigo');
    const valido = modo === 'app' ? esTotpValido(escrito) : esCodigoRecuperacionValido(escrito);
    if (!valido) {
      setErrores({
        codigo:
          modo === 'app'
            ? ERROR_TOTP
            : 'Un código de recuperación tiene 24 letras y números, como ABCD-EFGH-IJKL-MNOP-QRST-UVWX.',
      });
      campoCodigo.current?.focus();
      return;
    }
    setErrores({});
    await conEnvio(async () => {
      try {
        if (modo === 'app') {
          await pedirApi<RespuestaSegundoPaso>('auth/totp', {
            cuerpo: { codigo: normalizarTotp(escrito) },
            csrf: csrf.current,
          });
          entrar();
        } else {
          const respuesta = await pedirApi<RespuestaRecuperacion>('auth/recuperacion', {
            cuerpo: { codigo: escrito.trim() },
            csrf: csrf.current,
          });
          csrf.current = null;
          setPaso({ tipo: 'recuperacion_usada', restantes: respuesta.codigosRestantes });
        }
      } catch (causa) {
        if (esError(causa, 'no_autenticado')) return volverAEmpezar(VENCIO_SEGUNDO_PASO);
        errorDeCodigo(causa);
      }
    });
  }

  async function activar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviandoRef.current) return;
    const escrito = valorDe(evento, 'codigo');
    const nuevaEnviada = valorDe(evento, 'nueva');
    const nuevos: typeof errores = {};
    if (largoContrasena(nuevaEnviada) < MIN_CONTRASENA) {
      nuevos.nueva = `Debe tener al menos ${MIN_CONTRASENA} caracteres.`;
    }
    if (valorDe(evento, 'confirmacion') !== nuevaEnviada) {
      nuevos.confirmacion = 'No coincide con la contraseña nueva.';
    }
    if (!esTotpValido(escrito)) nuevos.codigo = ERROR_TOTP;
    setErrores(nuevos);
    if (nuevos.nueva || nuevos.confirmacion || nuevos.codigo) {
      // El foco va al primer campo con error (WCAG 3.3.1).
      (nuevos.nueva
        ? campoNueva
        : nuevos.confirmacion
          ? campoConfirmacion
          : campoCodigo
      ).current?.focus();
      return;
    }
    await conEnvio(async () => {
      try {
        const respuesta = await pedirApi<RespuestaActivar>('auth/totp/activar', {
          cuerpo: { codigo: normalizarTotp(escrito), nueva: nuevaEnviada },
          csrf: csrf.current,
        });
        csrf.current = null;
        setCodigo('');
        setNueva('');
        setConfirmacion('');
        setPaso({ tipo: 'codigos', codigos: respuesta.codigosRecuperacion });
      } catch (causa) {
        if (esError(causa, 'no_autenticado')) return volverAEmpezar(VENCIO_SEGUNDO_PASO);
        if (ERRORES_CONTRASENA_NUEVA.some((codigoError) => esError(causa, codigoError))) {
          setErrores({ nueva: mensajeDe(causa) });
          campoNueva.current?.focus();
          return;
        }
        if (esError(causa, 'conflicto')) {
          // La clave cambió (se pidió otra, p. ej. en otra pestaña): se genera una nueva.
          pedirSecreto(
            'La clave cambió. Borre de la app la cuenta que agregó, escanee el código nuevo y escriba el código.',
          );
          return;
        }
        errorDeCodigo(causa);
      }
    });
  }

  async function copiarClave(secreto: string) {
    try {
      await navigator.clipboard.writeText(secreto);
      setMensaje({ texto: 'Clave copiada. Péguela en la app autenticadora.', tono: 'info' });
    } catch {
      error('No se pudo copiar la clave. Escríbala a mano.');
    }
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

  const campoTotp = (ayuda: string) => (
    <Campo
      ref={campoCodigo}
      key="app"
      etiqueta="Código de 6 dígitos"
      ayuda={ayuda}
      name="codigo"
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9 ]*"
      required
      maxLength={7}
      value={codigo}
      onChange={(e) => setCodigo(e.target.value)}
      error={errores.codigo ?? null}
      readOnly={enviando}
    />
  );

  return (
    <Tarjeta className="flex flex-col gap-5">
      {aviso ? <Aviso tono="info">{aviso}</Aviso> : null}
      {/* Una sola región para todos los pasos: queda montada y anuncia cada mensaje. */}
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />

      {paso.tipo === 'credenciales' ? (
        <form
          method="post"
          onSubmit={(e) => void enviarCredenciales(e)}
          noValidate
          className="flex flex-col gap-4"
        >
          {encabezado('Ingresar')}
          <Campo
            ref={campoCorreo}
            etiqueta="Correo"
            type="email"
            name="correo"
            autoComplete="username"
            spellCheck={false}
            required
            maxLength={254}
            value={correo}
            onChange={(e) => setCorreo(e.target.value)}
            error={errores.correo ?? null}
            readOnly={enviando}
          />
          <Campo
            ref={campoContrasena}
            etiqueta="Contraseña"
            type="password"
            name="contrasena"
            autoComplete="current-password"
            required
            maxLength={MAX_CONTRASENA}
            value={contrasena}
            onChange={(e) => setContrasena(e.target.value)}
            error={errores.contrasena ?? null}
            readOnly={enviando}
          />
          <div role="group" aria-labelledby={idTituloTurnstile} className="flex flex-col gap-1.5">
            <p id={idTituloTurnstile} className="text-sm font-medium text-neutral-900">
              Verificación de seguridad
            </p>
            <Turnstile
              claveSitio={claveSitio}
              accion="admin-login"
              alCambiar={setTokenTurnstile}
              alEstado={setEstadoTurnstile}
              reinicio={reinicioTurnstile}
            />
            <p className="text-sm text-neutral-700">{TEXTO_TURNSTILE[estadoTurnstile]}</p>
          </div>
          <Boton type="submit" ocupado={enviando} textoOcupado="Verificando…" ancho>
            Continuar
          </Boton>
        </form>
      ) : null}

      {paso.tipo === 'totp' ? (
        <form
          method="post"
          onSubmit={(e) => void enviarSegundoPaso(e, paso.modo)}
          noValidate
          className="flex flex-col gap-4"
        >
          {paso.modo === 'app'
            ? encabezado('Código de la app')
            : encabezado('Código de recuperación')}
          {paso.modo === 'app' ? (
            campoTotp(
              'Abra su app autenticadora y escriba el código de 6 dígitos del panel de Interoffice.',
            )
          ) : (
            <Campo
              ref={campoCodigo}
              key="recuperacion"
              etiqueta="Código de recuperación"
              ayuda="Escriba uno de los códigos que guardó al configurar la app. Cada código sirve una sola vez."
              name="codigo"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              required
              maxLength={40}
              value={codigo}
              onChange={(e) => setCodigo(e.target.value)}
              error={errores.codigo ?? null}
              readOnly={enviando}
            />
          )}
          <Boton type="submit" ocupado={enviando} textoOcupado="Verificando…" ancho>
            Entrar
          </Boton>
          <div className="flex flex-wrap justify-between gap-2 text-sm">
            <Boton
              variante="enlace"
              aria-disabled={enviando || undefined}
              onClick={() =>
                siLibre(() => {
                  setCodigo('');
                  setErrores({});
                  setMensaje(null);
                  setPaso({ tipo: 'totp', modo: paso.modo === 'app' ? 'recuperacion' : 'app' });
                })
              }
            >
              {paso.modo === 'app'
                ? 'No tengo el teléfono: usar un código de recuperación'
                : 'Usar la app autenticadora'}
            </Boton>
            <Boton
              variante="enlace"
              aria-disabled={enviando || undefined}
              onClick={() => siLibre(() => volverAEmpezar(null))}
            >
              Volver
            </Boton>
          </div>
        </form>
      ) : null}

      {paso.tipo === 'enrolar' ? (
        <form
          method="post"
          onSubmit={(e) => void activar(e)}
          noValidate
          className="flex flex-col gap-4"
        >
          {encabezado(
            'Configure la app autenticadora',
            'Es su primer ingreso: el panel pide un código de una app autenticadora (por ejemplo, Google Authenticator, Microsoft Authenticator o Aegis) en cada ingreso.',
          )}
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
                  <p className="mt-2 text-sm text-neutral-700">
                    Si la app está en este mismo equipo:{' '}
                    <a
                      href={paso.datos.uri}
                      className="text-sky-800 underline underline-offset-2 hover:text-sky-950"
                    >
                      abrir la clave en la app
                    </a>
                    .
                  </p>
                </li>
                <li>
                  Si no puede escanearlo, escriba esta clave en la app (tipo «basada en tiempo»):
                  <p className="mt-2 rounded-md bg-neutral-100 px-3 py-2 font-mono text-base break-all">
                    {agrupar(paso.datos.secreto)}
                  </p>
                  <div className="mt-2">
                    <Boton
                      variante="secundario"
                      onClick={() => void copiarClave(paso.datos?.secreto ?? '')}
                    >
                      Copiar clave
                    </Boton>
                  </div>
                </li>
                <li>
                  Cambie la contraseña que le entregaron por una suya y escriba el código de 6
                  dígitos que muestra la app.
                </li>
              </ol>
              {/* El gestor de contraseñas sabe a qué cuenta guardar la nueva (ASVS 6.2.7). */}
              <input
                type="email"
                name="usuario"
                autoComplete="username"
                value={correo}
                readOnly
                hidden
              />
              <Campo
                ref={campoNueva}
                etiqueta="Contraseña nueva"
                type="password"
                name="nueva"
                autoComplete="new-password"
                required
                maxLength={MAX_CONTRASENA}
                ayuda={`La que le entregaron deja de servir. Al menos ${MIN_CONTRASENA} caracteres; una frase larga es más segura y fácil de recordar.`}
                value={nueva}
                onChange={(e) => setNueva(e.target.value)}
                error={errores.nueva ?? null}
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
                value={confirmacion}
                onChange={(e) => setConfirmacion(e.target.value)}
                error={errores.confirmacion ?? null}
                readOnly={enviando}
              />
              {campoTotp('El código cambia cada 30 segundos; escriba el que vea ahora.')}
              <Boton type="submit" ocupado={enviando} textoOcupado="Activando…" ancho>
                Activar
              </Boton>
            </>
          ) : paso.error ? (
            <>
              <Aviso tono="error">{paso.error}</Aviso>
              <Boton onClick={() => pedirSecreto()} ancho>
                Reintentar
              </Boton>
            </>
          ) : (
            <p className="text-neutral-700">Preparando la clave…</p>
          )}
          <Boton
            variante="enlace"
            aria-disabled={enviando || undefined}
            onClick={() => siLibre(() => volverAEmpezar(null))}
          >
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
            {paso.restantes === 0
              ? 'Ya no le quedan códigos de recuperación. Genere códigos nuevos en «Mi cuenta» antes de salir.'
              : `${paso.restantes === 1 ? 'Le queda 1 código.' : `Le quedan ${paso.restantes} códigos.`} Si perdió el teléfono, pida que le restablezcan el acceso para configurar la app de nuevo. Puede generar códigos nuevos en «Mi cuenta».`}
          </Aviso>
          <Boton onClick={entrar} ancho>
            Entrar al panel
          </Boton>
        </div>
      ) : null}
    </Tarjeta>
  );
}
