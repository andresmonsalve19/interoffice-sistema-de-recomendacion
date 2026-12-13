'use client';

import { DIGITOS_CODIGO, VIGENCIA_CODIGO_MS } from '@interoffice/shared';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { type EstadoTurnstile, Turnstile } from '../componentes/turnstile';
import {
  Aviso,
  Boton,
  Campo,
  Casilla,
  FOCO,
  Opciones,
  RegionMensaje,
  Tarjeta,
} from '../componentes/ui';
import { mensajeDe, pedirApi } from '../lib/api';
import {
  DOCUMENTOS_POR_TIPO,
  type Errores,
  esCodigoValido,
  LARGO_MAXIMO_NOMBRE,
  NOMBRES_DOCUMENTO,
  NOMBRES_TIPO,
  normalizarCodigo,
  revisarDocumento,
  revisarRegistro,
  separarNitConDv,
  type TipoCliente,
  type TipoDocumento,
} from '../lib/identificacion';
import {
  type Accion,
  accionAnteError,
  type Envio,
  type Mensaje,
  type Paso,
  pasoInicial,
  pasoSiguiente,
} from '../lib/pasos';
import { AVISO_FIN_SESION, olvidarFinSesion, tomarAvisoFinSesion } from '../lib/fin-sesion';
import { avisarCambioSesion, type EstadoIdentificacion, leerSesion, salir } from '../lib/sesion';
import { AUTORIZACION_DATOS } from '../lib/textos';

/** Adónde va quien ya tiene sesión con su lista. */
export const RUTA_ASESOR = '/asesor';

/**
 * La API limita a un código por minuto por cliente (docs/03 §15). Esperar aquí solo evita el
 * 429: la regla la aplica la API (context/12 B52).
 */
const ESPERA_REENVIO_S = 60;

/** Minutos que vale un código: los mismos con que la API arma el correo. */
const MINUTOS_CODIGO = Math.round(VIGENCIA_CODIGO_MS / 60_000);

/** Lo que se anuncia mientras se envía (el botón cambia de texto, pero eso no se lee solo). */
const TEXTO_ENVIANDO: Record<Envio | 'salir', string> = {
  identificar: 'Consultando su documento…',
  registro: 'Registrando sus datos…',
  codigo: 'Verificando el código…',
  reenvio: 'Pidiendo otro código…',
  salir: 'Volviendo al inicio…',
};

/** Estados de la verificación que piden algo a la persona: solo estos se anuncian. */
const PROBLEMAS_TURNSTILE: ReadonlySet<EstadoTurnstile> = new Set([
  'vencido',
  'error',
  'sin_cargar',
]);

const TEXTO_TURNSTILE: Record<EstadoTurnstile, string> = {
  pendiente: 'Comprobando que no es un robot…',
  listo: 'Verificación lista.',
  vencido: 'La verificación venció y se está renovando. Si no se renueva, recargue la página.',
  error: 'La verificación falló. Recargue la página e intente de nuevo.',
  sin_cargar:
    'No cargó la verificación. Revise su conexión o desactive el bloqueador de contenido y recargue la página.',
};

const TITULOS: Record<Exclude<Paso['tipo'], 'cargando'>, string> = {
  identificar: 'Identifíquese para ver sus precios',
  registro: 'Regístrese para continuar',
  codigo: 'Escriba el código que le enviamos',
};

const ORDEN_CAMPOS: readonly (keyof Errores)[] = [
  'documento',
  'dv',
  'nombre',
  'correo',
  'autorizaDatos',
  'codigo',
];

/** Valor de un campo del formulario enviado: cubre el autocompletado que no avisa a React. */
function valorDe(evento: FormEvent<HTMLFormElement>, nombre: string): string | null {
  const valor = new FormData(evento.currentTarget).get(nombre);
  return typeof valor === 'string' ? valor : null;
}

/**
 * Identificación del cliente (tarea 6.1, ADR-010, context/08): documento → lista 1 directo,
 * lista 2 con un código al correo registrado, o registro si no está. La lista la decide la API
 * y queda atada a la sesión en el servidor: la web nunca la conoce ni la envía.
 */
export function Acceso({ claveSitio }: { claveSitio: string }) {
  const router = useRouter();
  const titulo = useRef<HTMLHeadingElement>(null);
  const formulario = useRef<HTMLFormElement>(null);
  const enviandoRef = useRef(false);
  /** Ya se entró: los botones quedan ocupados hasta que cargue el asesor. */
  const navegando = useRef(false);
  const idExplicacionCodigo = useId();
  const idEsperaReenvio = useId();

  const [paso, setPaso] = useState<Paso>({ tipo: 'cargando' });
  /** Qué se está enviando, o `null`. */
  const [envio, setEnvio] = useState<Envio | 'salir' | null>(null);
  const enviando = envio !== null;
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const [errores, setErrores] = useState<Errores>({});

  const [tipo, setTipo] = useState<TipoCliente>('PERSONA_NATURAL');
  const [tipoDoc, setTipoDoc] = useState<TipoDocumento>('CC');
  const [documento, setDocumento] = useState('');
  const [dv, setDv] = useState('');
  const [nombre, setNombre] = useState('');
  const [correo, setCorreo] = useState('');
  const [autoriza, setAutoriza] = useState(false);
  const [codigo, setCodigo] = useState('');

  const [token, setToken] = useState<string | null>(null);
  const [estadoTurnstile, setEstadoTurnstile] = useState<EstadoTurnstile>('pendiente');
  const [reinicioTurnstile, setReinicioTurnstile] = useState(0);
  /** Hora (ms) desde la que se puede pedir otro código. */
  const [reenvioDesde, setReenvioDesde] = useState(0);
  const [ahora, setAhora] = useState(() => Date.now());

  // Al cargar: quien ya tiene sesión sigue al asesor; quien espera un código, a escribirlo.
  useEffect(() => {
    const control = new AbortController();
    leerSesion(control.signal)
      .then((sesion) => {
        const accion = pasoInicial(sesion);
        // Se lee siempre, aquí y si falla la lectura, para que no quede guardado y aparezca otro
        // día. No antes de leer la sesión: en desarrollo el efecto corre dos veces.
        const finSesion = tomarAvisoFinSesion();
        if (accion.tipo === 'entrar') {
          // La sesión no se creó en esta pestaña después del aviso (otra persona pudo
          // identificarse en otra): lo que se escribía antes no pasa a esta sesión.
          olvidarFinSesion();
          navegando.current = true;
          router.replace(RUTA_ASESOR);
        } else if (accion.tipo === 'ir') {
          setPaso(accion.paso);
          // La sesión terminó mientras usaba el asesor: se dice por qué volvió aquí (WCAG 2.2.1).
          if (finSesion) setMensaje({ texto: AVISO_FIN_SESION, tono: 'info' });
        } else {
          setPaso({ tipo: 'identificar' });
          if (accion.tipo === 'mensaje') setMensaje(accion.mensaje);
        }
      })
      .catch((error: unknown) => {
        if (control.signal.aborted) return;
        tomarAvisoFinSesion();
        // La región del mensaje ya está montada (también mientras carga): se anuncia.
        setPaso({ tipo: 'identificar' });
        setMensaje({ texto: mensajeDe(error), tono: 'error' });
      });
    return () => control.abort();
  }, [router]);

  // El título de la pestaña dice en qué paso va (WCAG 2.4.2).
  useEffect(() => {
    if (paso.tipo !== 'cargando') document.title = `${TITULOS[paso.tipo]} · Asesor Interoffice`;
  }, [paso.tipo]);

  // Al cambiar de paso, el foco va al título: el lector de pantalla anuncia dónde está.
  const tipoPaso = paso.tipo;
  const primerPaso = useRef(true);
  useEffect(() => {
    if (tipoPaso === 'cargando') return;
    if (primerPaso.current) {
      primerPaso.current = false;
      return;
    }
    titulo.current?.focus();
  }, [tipoPaso]);

  // Cuenta regresiva para pedir otro código; solo corre mientras hay que esperar.
  const esperaReenvio = Math.max(0, Math.ceil((reenvioDesde - ahora) / 1000));
  useEffect(() => {
    if (reenvioDesde <= Date.now()) return;
    const intervalo = setInterval(() => {
      const hora = Date.now();
      setAhora(hora);
      if (hora >= reenvioDesde) clearInterval(intervalo);
    }, 1000);
    return () => clearInterval(intervalo);
  }, [reenvioDesde]);

  /** Evita el doble envío: la API cuenta cada intento, también el repetido. */
  async function conEnvio(que: Envio | 'salir', tarea: () => Promise<void>) {
    if (enviandoRef.current || navegando.current) return;
    enviandoRef.current = true;
    setEnvio(que);
    setMensaje(null);
    try {
      await tarea();
    } finally {
      if (!navegando.current) {
        enviandoRef.current = false;
        setEnvio(null);
      }
    }
  }

  /**
   * Muestra los errores por campo y lleva el foco al primero (WCAG 3.3.1). Con varios, un
   * resumen arriba dice cuántos hay.
   */
  function marcarErrores(nuevos: Errores) {
    setErrores(nuevos);
    const cuantos = ORDEN_CAMPOS.filter((campo) => nuevos[campo]).length;
    if (cuantos > 1) setMensaje({ texto: `Revise los ${cuantos} campos marcados.`, tono: 'error' });
    const primero = ORDEN_CAMPOS.find((campo) => nuevos[campo]);
    if (!primero) return;
    // Después de pintar el error, para que el lector lo lea con el campo.
    requestAnimationFrame(() => {
      formulario.current?.querySelector<HTMLElement>(`[name="${primero}"]`)?.focus();
    });
  }

  function irA(siguiente: Paso, aviso: Mensaje | null = null) {
    setErrores({});
    setMensaje(aviso);
    setPaso(siguiente);
  }

  /** Borra el error de un campo al corregirlo. */
  function limpiar(campo: keyof Errores) {
    setErrores((actuales) => {
      if (!actuales[campo]) return actuales;
      const resto = { ...actuales };
      delete resto[campo];
      return resto;
    });
  }

  /** Aplica lo que decidió `lib/pasos.ts` para una respuesta o un error. */
  function aplicar(accion: Accion) {
    switch (accion.tipo) {
      case 'entrar':
        navegando.current = true;
        // Se acaba de abrir otra sesión: las otras pestañas no deben quedar con la anterior.
        avisarCambioSesion();
        router.replace(RUTA_ASESOR);
        return;
      case 'ir':
        if (accion.codigoNuevo) {
          setCodigo('');
          setReenvioDesde(Date.now() + ESPERA_REENVIO_S * 1000);
          setAhora(Date.now());
        }
        irA(accion.paso, accion.aviso);
        return;
      case 'campos':
        if (accion.borrarCodigo) setCodigo('');
        marcarErrores(accion.errores);
        return;
      case 'mensaje':
        setMensaje(accion.mensaje);
    }
  }

  /** Envía a la API y sigue según la respuesta. */
  function enviar(
    que: Envio,
    pedido: () => Promise<EstadoIdentificacion>,
    alTerminar?: () => void,
  ) {
    void conEnvio(que, async () => {
      try {
        aplicar(pasoSiguiente(await pedido(), que));
      } catch (error) {
        aplicar(accionAnteError(error, que));
      } finally {
        alTerminar?.();
      }
    });
  }

  /**
   * Un token de Turnstile sirve una vez: se suelta al usarlo (un doble clic no lo reenvía) y
   * tras cada intento el widget pide otro.
   */
  function tokenParaEnviar(): string | null {
    if (token) {
      setToken(null);
      return token;
    }
    setMensaje({
      texto:
        estadoTurnstile === 'pendiente'
          ? 'Espere a que termine la verificación de seguridad y envíe de nuevo.'
          : TEXTO_TURNSTILE[estadoTurnstile],
      tono: 'error',
    });
    return null;
  }

  function enviarIdentificacion(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const datos = {
      tipo,
      tipoDoc,
      documento: valorDe(evento, 'documento') ?? documento,
      dv: valorDe(evento, 'dv') ?? dv,
    };
    const revisado = revisarDocumento(datos);
    if (!revisado.ok) {
      marcarErrores(revisado.errores);
      return;
    }
    setErrores({});
    const turnstile = tokenParaEnviar();
    if (!turnstile) return;
    enviar(
      'identificar',
      () => pedirApi('identificar', { cuerpo: { ...revisado.documento, turnstile } }),
      () => setReinicioTurnstile((n) => n + 1),
    );
  }

  function enviarRegistro(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const revisado = revisarRegistro({
      tipo,
      tipoDoc,
      documento: valorDe(evento, 'documento') ?? documento,
      dv: valorDe(evento, 'dv') ?? dv,
      nombre: valorDe(evento, 'nombre') ?? nombre,
      correo: valorDe(evento, 'correo') ?? correo,
      autorizaDatos: autoriza,
    });
    if (!revisado.ok) {
      marcarErrores(revisado.errores);
      return;
    }
    setErrores({});
    const turnstile = tokenParaEnviar();
    if (!turnstile) return;
    enviar(
      'registro',
      () => pedirApi('registro', { cuerpo: { ...revisado.registro, turnstile } }),
      () => setReinicioTurnstile((n) => n + 1),
    );
  }

  function enviarCodigo(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const escrito = normalizarCodigo(valorDe(evento, 'codigo') ?? codigo);
    if (!esCodigoValido(escrito)) {
      marcarErrores({ codigo: `Escriba los ${DIGITOS_CODIGO} dígitos del código.` });
      return;
    }
    setErrores({});
    enviar('codigo', () => pedirApi('codigo/verificar', { cuerpo: { codigo: escrito } }));
  }

  function pedirOtroCodigo() {
    if (esperaReenvio > 0) return;
    enviar('reenvio', () => pedirApi('codigo/reenviar', { metodo: 'POST' }));
  }

  /**
   * Vuelve a empezar con otro documento: la sesión que espera el código se cierra. Si no se
   * pudo cerrar, identificarse de nuevo la reemplaza igual.
   */
  function usarOtroDocumento() {
    void conEnvio('salir', async () => {
      // Quien sigue con otro documento puede ser otra persona: no le queda nada de antes.
      olvidarFinSesion();
      await salir();
      setCodigo('');
      irA({ tipo: 'identificar' });
    });
  }

  function cambiarTipo(nuevo: TipoCliente) {
    setTipo(nuevo);
    const permitidos = DOCUMENTOS_POR_TIPO[nuevo];
    if (!permitidos.includes(tipoDoc)) setTipoDoc(permitidos[0] ?? 'NIT');
    setErrores({});
  }

  const camposDocumento = (
    <>
      <Opciones
        leyenda="¿Quién compra?"
        nombre="tipo"
        valor={tipo}
        opciones={(['PERSONA_NATURAL', 'EMPRESA'] as const).map((t) => [t, NOMBRES_TIPO[t]])}
        alCambiar={cambiarTipo}
        bloqueado={enviando}
      />
      {DOCUMENTOS_POR_TIPO[tipo].length > 1 ? (
        <Opciones
          leyenda="Tipo de documento"
          nombre="tipoDoc"
          valor={tipoDoc}
          opciones={DOCUMENTOS_POR_TIPO[tipo].map((t) => [t, NOMBRES_DOCUMENTO[t]])}
          alCambiar={(nuevo) => {
            setTipoDoc(nuevo);
            setErrores({});
          }}
          bloqueado={enviando}
        />
      ) : null}
      {/* En pantallas angostas, el DV va debajo: así su ayuda y su error se leen enteros. */}
      <div className="flex flex-col gap-5 sm:flex-row sm:gap-3">
        <div className="min-w-0 flex-1">
          <Campo
            etiqueta={
              tipoDoc === 'NIT'
                ? 'NIT (sin el DV)'
                : `Número de ${NOMBRES_DOCUMENTO[tipoDoc].toLowerCase()}`
            }
            name="documento"
            inputMode="numeric"
            autoComplete="off"
            spellCheck={false}
            maxLength={40}
            aria-required
            value={documento}
            onChange={(e) => {
              // Un NIT pegado con su DV ("900.123.456-7") se reparte en los dos campos.
              const separado = tipoDoc === 'NIT' ? separarNitConDv(e.target.value) : null;
              if (separado) {
                setDocumento(separado.documento);
                setDv(separado.dv);
                limpiar('dv');
              } else setDocumento(e.target.value);
              limpiar('documento');
            }}
            readOnly={enviando}
            error={errores.documento ?? null}
            ayuda="Solo números, sin puntos ni guiones."
          />
        </div>
        {tipoDoc === 'NIT' ? (
          <div className="sm:w-36 sm:shrink-0">
            <Campo
              etiqueta="DV"
              name="dv"
              inputMode="numeric"
              autoComplete="off"
              maxLength={1}
              aria-required
              value={dv}
              onChange={(e) => {
                setDv(e.target.value);
                limpiar('dv');
              }}
              readOnly={enviando}
              error={errores.dv ?? null}
              ayuda="Dígito de verificación"
            />
          </div>
        ) : null}
      </div>
    </>
  );

  const verificacion = (accion: 'identificar' | 'registro') => (
    <div className="flex flex-col gap-1.5">
      <Turnstile
        // Una clave por acción: al pasar al registro se monta otro widget con su acción.
        key={accion}
        claveSitio={claveSitio}
        accion={accion}
        alCambiar={setToken}
        alEstado={setEstadoTurnstile}
        reinicio={reinicioTurnstile}
      />
      {/* Solo se anuncian los problemas: «Comprobando…» y «lista» no interrumpen. */}
      <p className="text-sm text-neutral-700">
        {PROBLEMAS_TURNSTILE.has(estadoTurnstile) ? null : TEXTO_TURNSTILE[estadoTurnstile]}
      </p>
      <p className="text-sm font-medium text-red-800" role="status">
        {PROBLEMAS_TURNSTILE.has(estadoTurnstile) ? TEXTO_TURNSTILE[estadoTurnstile] : null}
      </p>
    </div>
  );

  return (
    // Mientras carga, la tarjeta ya ocupa el alto del formulario de identificación (741 a 749 px
    // medidos de 412 a 1280 px de ancho): así el pie no salta al llegar el formulario (CLS, 6.5).
    <Tarjeta className={`flex flex-col gap-5 ${paso.tipo === 'cargando' ? 'min-h-[46rem]' : ''}`}>
      <div>
        {paso.tipo === 'cargando' ? (
          <p className="text-neutral-700">Cargando…</p>
        ) : (
          <h2
            ref={titulo}
            tabIndex={-1}
            className={`rounded-sm text-xl font-semibold text-neutral-900 ${FOCO}`}
          >
            {TITULOS[paso.tipo]}
          </h2>
        )}

        {/* Montada desde que carga: un error de la carga inicial también se anuncia. */}
        <RegionMensaje
          className="has-[>div>*]:mt-4"
          mensaje={mensaje?.texto ?? null}
          tono={mensaje?.tono ?? 'error'}
        />
        <p role="status" className="sr-only">
          {envio ? TEXTO_ENVIANDO[envio] : null}
        </p>
      </div>

      {paso.tipo === 'identificar' ? (
        <form
          ref={formulario}
          noValidate
          onSubmit={enviarIdentificacion}
          className="flex flex-col gap-5"
        >
          <p className="text-neutral-700">
            Con su cédula o NIT le mostramos sus precios. Si es su primera vez, le pediremos unos
            datos para registrarse.
          </p>
          {camposDocumento}
          {verificacion('identificar')}
          {/* Antes del botón, para leerlo antes de actuar. Aviso provisional: la política de
              tratamiento de datos la redacta Interoffice (context/12 B57). */}
          <p className="text-sm text-neutral-700">
            Usamos su documento para identificarlo y mostrarle los precios que le corresponden.
          </p>
          <Boton type="submit" ancho ocupado={enviando} textoOcupado="Consultando…">
            Continuar
          </Boton>
        </form>
      ) : null}

      {paso.tipo === 'registro' ? (
        <form ref={formulario} noValidate onSubmit={enviarRegistro} className="flex flex-col gap-5">
          <p className="text-sm text-neutral-700">Todos los campos son obligatorios.</p>
          {camposDocumento}
          <Campo
            etiqueta={tipo === 'EMPRESA' ? 'Razón social' : 'Nombre completo'}
            name="nombre"
            autoComplete={tipo === 'EMPRESA' ? 'organization' : 'name'}
            // Una razón social se escribe como está registrada (siglas, «S.A.S.»).
            autoCapitalize={tipo === 'EMPRESA' ? 'none' : 'words'}
            maxLength={LARGO_MAXIMO_NOMBRE}
            aria-required
            value={nombre}
            onChange={(e) => {
              setNombre(e.target.value);
              limpiar('nombre');
            }}
            readOnly={enviando}
            error={errores.nombre ?? null}
          />
          <Campo
            etiqueta="Correo electrónico"
            name="correo"
            type="email"
            autoComplete="email"
            spellCheck={false}
            aria-required
            value={correo}
            onChange={(e) => {
              setCorreo(e.target.value);
              limpiar('correo');
            }}
            readOnly={enviando}
            error={errores.correo ?? null}
            ayuda="Allí le llegarán las cotizaciones."
          />
          <Casilla
            name="autorizaDatos"
            aria-required
            checked={autoriza}
            onChange={(e) => {
              if (enviando) return;
              setAutoriza(e.target.checked);
              limpiar('autorizaDatos');
            }}
            error={errores.autorizaDatos ?? null}
            etiqueta={AUTORIZACION_DATOS.etiqueta}
            ayuda={AUTORIZACION_DATOS.texto}
          />
          {verificacion('registro')}
          <div className="flex flex-col gap-3 sm:flex-row">
            <Boton type="submit" ancho ocupado={enviando} textoOcupado="Registrando…">
              Registrarme
            </Boton>
            <Boton
              variante="secundario"
              ancho
              aria-disabled={enviando || undefined}
              onClick={() => {
                if (!enviando) irA({ tipo: 'identificar' });
              }}
            >
              Volver
            </Boton>
          </div>
        </form>
      ) : null}

      {paso.tipo === 'codigo' ? (
        <form ref={formulario} noValidate onSubmit={enviarCodigo} className="flex flex-col gap-5">
          <p id={idExplicacionCodigo} className="text-neutral-700">
            Por seguridad, confirmamos que es usted.{' '}
            {paso.correo ? (
              <>
                Le enviamos un código de {DIGITOS_CODIGO} dígitos a <strong>{paso.correo}</strong>.
                Vence en {MINUTOS_CODIGO} minutos.
              </>
            ) : (
              <>
                Le enviamos un código de {DIGITOS_CODIGO} dígitos a su correo registrado. Vence{' '}
                {MINUTOS_CODIGO} minutos después de enviado.
              </>
            )}
          </p>
          <Campo
            etiqueta={`Código de ${DIGITOS_CODIGO} dígitos`}
            name="codigo"
            inputMode="numeric"
            autoComplete="one-time-code"
            spellCheck={false}
            maxLength={DIGITOS_CODIGO + 2}
            aria-required
            value={codigo}
            onChange={(e) => {
              setCodigo(e.target.value);
              limpiar('codigo');
            }}
            readOnly={enviando}
            error={errores.codigo ?? null}
            ayuda="Si no le llega, revise la carpeta de correo no deseado."
            describidoPor={idExplicacionCodigo}
          />
          <Boton type="submit" ancho ocupado={enviando} textoOcupado="Verificando…">
            Verificar
          </Boton>
          <div className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            {/* El nombre del botón no cambia cada segundo (el lector lo repetiría): la cuenta va
                aparte, como descripción. */}
            <span className="flex flex-wrap items-center gap-x-2">
              <Boton
                variante="enlace"
                aria-disabled={enviando || esperaReenvio > 0 || undefined}
                aria-describedby={esperaReenvio > 0 ? idEsperaReenvio : undefined}
                onClick={pedirOtroCodigo}
              >
                Pedir otro código
              </Boton>
              {esperaReenvio > 0 ? (
                <span id={idEsperaReenvio} className="text-sm text-neutral-700 tabular-nums">
                  Disponible en {esperaReenvio} s
                </span>
              ) : null}
            </span>
            <Boton
              variante="enlace"
              aria-disabled={enviando || undefined}
              onClick={usarOtroDocumento}
            >
              Usar otro documento
            </Boton>
          </div>
          <Aviso tono="info">
            ¿No tiene acceso a ese correo? Pídale a Interoffice que lo actualice.
          </Aviso>
        </form>
      ) : null}
    </Tarjeta>
  );
}
