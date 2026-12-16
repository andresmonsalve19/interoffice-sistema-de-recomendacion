'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { Contacto } from '../../componentes/contacto';
import { Boton, Campo, FOCO, RegionMensaje, Tarjeta } from '../../componentes/ui';
import { esError, mensajeDe, pedirApi } from '../../lib/api';
import {
  AYUDA_CONTRASENA_NUEVA,
  type Errores,
  NOMBRES_DOCUMENTO,
  revisarContrasenaNueva,
  RUTA_ASESOR,
  type TipoDocumento,
} from '../../lib/identificacion';
import { avisarCambioSesion } from '../../lib/sesion';

/** El token del enlace: 32 bytes en base64url, como lo genera la API (ADR-038). */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Errores de la API que son de la contraseña nueva (fácil de adivinar o filtrada). */
const CONTRASENA_DEBIL = ['contrasena_adivinable', 'contrasena_filtrada'] as const;

type Estado =
  | { tipo: 'revisando' }
  /** El enlace sirve; `cuenta`, el documento de la cuenta enmascarado («Cédula … ***456»). */
  | { tipo: 'listo'; token: string; cuenta: string }
  /** El enlace no sirve: se usó, se pidió otro, pasó su tiempo o llegó incompleto. */
  | { tipo: 'vencido' }
  /** No se pudo revisar (sin conexión, por ejemplo): se puede intentar otra vez. */
  | { tipo: 'error'; mensaje: string };

/** «Cédula de ciudadanía terminada en 456» o «NIT terminado en 456», desde lo que devuelve la API («***456»). */
function cuentaVisible(tipoDoc: string, documento: string): string {
  const nombre = NOMBRES_DOCUMENTO[tipoDoc as TipoDocumento] ?? 'Documento';
  const final = documento.replace(/^\*+/, '');
  // «la cédula … terminada», «el NIT … terminado».
  const terminado = tipoDoc === 'NIT' ? 'terminado' : 'terminada';
  return final ? `${nombre} ${terminado} en ${final}` : nombre;
}

/** El enlace no sirve (410) o no es un token (400): se pide otro. */
const esEnlaceInvalido = (error: unknown) =>
  esError(error, 'enlace_vencido') || esError(error, 'entrada_invalida');

/**
 * Crear una contraseña nueva con el enlace del correo (ADR-038): revisa que el enlace sirva,
 * pide la contraseña dos veces y, al guardarla, entra al asesor con una sesión nueva.
 */
export function Restablecer() {
  const router = useRouter();
  const titulo = useRef<HTMLHeadingElement>(null);
  const formulario = useRef<HTMLFormElement>(null);
  const enviandoRef = useRef(false);
  const idExplicacion = useId();
  const [estado, setEstado] = useState<Estado>({ tipo: 'revisando' });
  const [intento, setIntento] = useState(0);
  const [enviando, setEnviando] = useState(false);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [errores, setErrores] = useState<Errores>({});
  const [contrasena, setContrasena] = useState('');
  const [confirmacion, setConfirmacion] = useState('');

  /** El token del enlace; `undefined` hasta leerlo (una vez, aunque el efecto corra dos). */
  const token = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    // El token sale de la barra de direcciones apenas se lee: no queda en el historial.
    if (token.current === undefined) {
      const valor = window.location.hash.slice(1);
      if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
      token.current = TOKEN.test(valor) ? valor : null;
    }
    const leido = token.current;
    if (!leido) {
      setEstado({ tipo: 'vencido' });
      return;
    }
    const control = new AbortController();
    pedirApi<{ tipoDoc: string; documento: string }>('restablecer/revisar', {
      cuerpo: { token: leido },
      senal: control.signal,
    })
      .then(({ tipoDoc, documento }) =>
        setEstado({ tipo: 'listo', token: leido, cuenta: cuentaVisible(tipoDoc, documento) }),
      )
      .catch((error: unknown) => {
        if (control.signal.aborted) return;
        setEstado(
          esEnlaceInvalido(error)
            ? { tipo: 'vencido' }
            : { tipo: 'error', mensaje: mensajeDe(error) },
        );
      });
    return () => control.abort();
  }, [intento]);

  // Al cambiar de estado, el foco va al título: el lector anuncia dónde está.
  const primera = useRef(true);
  useEffect(() => {
    if (estado.tipo === 'revisando') return;
    if (primera.current) {
      primera.current = false;
      return;
    }
    titulo.current?.focus();
  }, [estado.tipo]);

  /** Borra el error de un campo al corregirlo. */
  function limpiar(campo: keyof Errores) {
    setErrores((actuales) => {
      if (!actuales[campo]) return actuales;
      const resto = { ...actuales };
      delete resto[campo];
      return resto;
    });
  }

  function marcar(nuevos: Errores) {
    setErrores(nuevos);
    const primero = (['contrasena', 'confirmacion'] as const).find((campo) => nuevos[campo]);
    if (!primero) return;
    requestAnimationFrame(() =>
      formulario.current?.querySelector<HTMLElement>(`[name="${primero}"]`)?.focus(),
    );
  }

  async function guardar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (estado.tipo !== 'listo' || enviandoRef.current) return;
    // Cubre el autocompletado del gestor de contraseñas, que no siempre avisa a React.
    const datos = new FormData(evento.currentTarget);
    const leer = (nombre: string, respaldo: string) => {
      const valor = datos.get(nombre);
      return typeof valor === 'string' ? valor : respaldo;
    };
    const nueva = {
      contrasena: leer('contrasena', contrasena),
      confirmacion: leer('confirmacion', confirmacion),
    };
    const problemas = revisarContrasenaNueva(nueva);
    if (Object.keys(problemas).length > 0) {
      marcar(problemas);
      return;
    }
    setErrores({});
    setMensaje(null);
    enviandoRef.current = true;
    setEnviando(true);
    try {
      await pedirApi('restablecer', {
        cuerpo: { token: estado.token, contrasena: nueva.contrasena },
      });
      // Se abrió otra sesión: las demás pestañas no siguen con la anterior.
      avisarCambioSesion();
      router.replace(RUTA_ASESOR);
      return;
    } catch (error) {
      setContrasena('');
      setConfirmacion('');
      if (esEnlaceInvalido(error)) setEstado({ tipo: 'vencido' });
      else if (CONTRASENA_DEBIL.some((codigo) => esError(error, codigo))) {
        marcar({ contrasena: mensajeDe(error) });
      } else setMensaje(mensajeDe(error));
    }
    enviandoRef.current = false;
    setEnviando(false);
  }

  const textoTitulo = {
    revisando: 'Revisando el enlace',
    error: 'No pudimos revisar el enlace',
    vencido: 'Este enlace ya no sirve',
    listo: 'Cree una contraseña nueva',
  }[estado.tipo];
  const idError = `${idExplicacion}-error`;

  // El título de la pestaña sigue al de la página (WCAG 2.4.2).
  useEffect(() => {
    document.title = `${textoTitulo} · Asesor Interoffice`;
  }, [textoTitulo]);

  return (
    <Tarjeta className="flex flex-col gap-5 max-sm:border-0 max-sm:bg-transparent max-sm:p-0 max-sm:shadow-none">
      <h1
        ref={titulo}
        tabIndex={-1}
        aria-describedby={
          estado.tipo === 'revisando'
            ? undefined
            : estado.tipo === 'error'
              ? `${idExplicacion} ${idError}`
              : idExplicacion
        }
        className={`rounded-sm text-[1.3125rem] leading-tight font-bold text-indigo sm:text-[1.625rem] ${FOCO}`}
      >
        {textoTitulo}
      </h1>

      {estado.tipo === 'revisando' ? (
        <p role="status" className="text-suave">
          Revisando el enlace…
        </p>
      ) : null}

      {estado.tipo === 'error' ? (
        <div className="flex flex-col gap-4">
          <p id={idExplicacion} className="text-suave">
            Revise su conexión e intente de nuevo.
          </p>
          <RegionMensaje id={idError} mensaje={estado.mensaje} />
          <Boton
            variante="secundario"
            onClick={() => {
              setEstado({ tipo: 'revisando' });
              setIntento((n) => n + 1);
              // El botón desaparece mientras se revisa: el foco no se pierde.
              titulo.current?.focus();
            }}
          >
            Intentar de nuevo
          </Boton>
        </div>
      ) : null}

      {estado.tipo === 'vencido' ? (
        <div className="flex flex-col gap-4">
          <p id={idExplicacion} className="text-suave">
            El enlace se usó, se pidió otro más nuevo o pasó su tiempo. Pida uno nuevo con su
            documento: le llega a su correo registrado.
          </p>
          <a
            href="/#recuperar"
            className={`inline-flex min-h-12 items-center justify-center rounded-boton bg-indigo px-4 font-semibold text-white hover:bg-indigo-osc ${FOCO}`}
          >
            Pedir un enlace nuevo
          </a>
          <div className="flex flex-col gap-1 text-sm text-suave">
            <p>¿Necesita ayuda? Escríbale a Interoffice.</p>
            <Contacto />
          </div>
        </div>
      ) : null}

      {estado.tipo === 'listo' ? (
        <form
          ref={formulario}
          noValidate
          onSubmit={(e) => void guardar(e)}
          className="flex flex-col gap-5"
        >
          <p id={idExplicacion} className="text-suave">
            Es para la cuenta con{' '}
            <strong className="font-semibold text-tinta">{estado.cuenta}</strong>. Escríbala dos
            veces. Al guardarla entra al asesor, y las sesiones que tenía abiertas en otros equipos
            se cierran. Si ese no es su documento, no siga: este enlace no es suyo.
          </p>
          <RegionMensaje mensaje={mensaje} />
          <Campo
            etiqueta="Contraseña nueva"
            name="contrasena"
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            aria-required
            value={contrasena}
            onChange={(e) => {
              setContrasena(e.target.value);
              limpiar('contrasena');
            }}
            readOnly={enviando}
            error={errores.contrasena ?? null}
            ayuda={AYUDA_CONTRASENA_NUEVA}
          />
          <Campo
            etiqueta="Repita la contraseña"
            name="confirmacion"
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            aria-required
            value={confirmacion}
            onChange={(e) => {
              setConfirmacion(e.target.value);
              limpiar('confirmacion');
            }}
            readOnly={enviando}
            error={errores.confirmacion ?? null}
          />
          <Boton type="submit" ancho grande ocupado={enviando} textoOcupado="Guardando…">
            Guardar y entrar
          </Boton>
          <a
            href="/"
            className={`self-center rounded-sm font-semibold text-marino underline-offset-2 hover:underline ${FOCO}`}
          >
            Volver al inicio
          </a>
        </form>
      ) : null}
    </Tarjeta>
  );
}
