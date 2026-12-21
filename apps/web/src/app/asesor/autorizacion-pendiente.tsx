'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { SesionCliente } from '@interoffice/shared';
import { TextoAutorizacion } from '../../componentes/autorizacion';
import { Boton, Casilla, RegionMensaje } from '../../componentes/ui';
import { ErrorApi, esError, mensajeDe, pedirApi } from '../../lib/api';
import {
  AUTORIZACION_DATOS,
  resumenAutorizacion,
  SEGUIMIENTO_COMERCIAL,
  TEXTO_CAMBIO,
} from '../../lib/textos';
import { useTextosLegales } from '../../lib/textos-legales';

/**
 * Quien entró sin haber aceptado la autorización de datos (lo cargó el admin) o con el borrador de
 * antes de la salida la acepta antes de usar el asesor (context/12 B94 punto 20 y B100). La API tampoco deja usarlo antes.
 * La casilla del seguimiento comercial es aparte y opcional.
 */
export function AutorizacionPendiente({
  nombre,
  alAceptar,
  alSinSesion,
}: {
  nombre: string | null;
  alAceptar: () => void;
  /** La sesión venció (30 min sin uso) o se cerró: vuelve al inicio. */
  alSinSesion: () => void;
}) {
  const [autoriza, setAutoriza] = useState(false);
  const [seguimiento, setSeguimiento] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCasilla, setErrorCasilla] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const { textos, recargar } = useTextosLegales();
  const legales = textos.estado === 'listo' ? textos.textos : null;
  const titulo = useRef<HTMLHeadingElement>(null);
  const casilla = useRef<HTMLInputElement>(null);

  useEffect(() => {
    titulo.current?.focus();
  }, []);

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    if (!autoriza) {
      setErrorCasilla('Debe autorizar el tratamiento de sus datos para usar el asesor.');
      // El foco en la casilla hace que el lector de pantalla lea el error (WCAG 3.3.1).
      casilla.current?.focus();
      return;
    }
    if (!legales) {
      setErrorCasilla('Espere a que cargue el texto de la autorización y léalo.');
      casilla.current?.focus();
      return;
    }
    setEnviando(true);
    setError(null);
    try {
      const sesion = await pedirApi<SesionCliente>('autorizacion', {
        cuerpo: {
          autorizaDatos: true,
          versionAutorizacion: legales.autorizacion.version,
          aceptaSeguimiento: seguimiento,
          ...(seguimiento ? { versionSeguimiento: legales.seguimiento.version } : {}),
        },
      });
      if (sesion.estado === 'ACCESO' && !sesion.autorizacionPendiente) alAceptar();
      else alSinSesion();
    } catch (e) {
      if (esError(e, 'sin_sesion') || (e instanceof ErrorApi && e.estado === 401)) {
        return alSinSesion();
      }
      if (esError(e, 'autorizacion_desactualizada')) {
        // El panel publicó otro texto con la página abierta: se trae y se vuelve a aceptar.
        setAutoriza(false);
        setSeguimiento(false);
        recargar();
        setError(TEXTO_CAMBIO);
      } else setError(mensajeDe(e));
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={(e) => void enviar(e)} noValidate className="flex max-w-2xl flex-col gap-4">
      <h1 ref={titulo} tabIndex={-1} className="text-2xl font-bold text-indigo outline-none">
        {nombre ? `${nombre}, falta` : 'Falta'} su autorización de datos
      </h1>
      <p className="text-tinta">
        Para usar el asesor, lea y acepte la autorización de tratamiento de datos de Interoffice. El
        contacto del área comercial es aparte y opcional: puede dejarlo sin marcar.
      </p>
      <TextoAutorizacion abierto textos={textos} alReintentar={recargar} />
      <Casilla
        ref={casilla}
        name="autorizaDatos"
        aria-required
        checked={autoriza}
        onChange={(e) => {
          if (enviando) return;
          setAutoriza(e.target.checked);
          setErrorCasilla(null);
        }}
        error={errorCasilla}
        etiqueta={AUTORIZACION_DATOS.etiqueta}
        ayuda={resumenAutorizacion(legales?.autorizacion.version ?? null)}
      />
      <Casilla
        name="aceptaSeguimiento"
        checked={seguimiento}
        onChange={(e) => {
          if (!enviando) setSeguimiento(e.target.checked);
        }}
        etiqueta={SEGUIMIENTO_COMERCIAL.etiqueta}
        ayuda={legales?.seguimiento.texto ?? 'Cargando el texto…'}
      />
      <RegionMensaje mensaje={error} />
      {/* Para salir sin aceptar, «Salir» del menú. */}
      <Boton type="submit" grande ocupado={enviando} textoOcupado="Guardando…">
        Aceptar y continuar
      </Boton>
    </form>
  );
}
