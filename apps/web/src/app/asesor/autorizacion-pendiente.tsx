'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { SesionCliente } from '@interoffice/shared';
import { TextoAutorizacion } from '../../componentes/autorizacion';
import { Boton, Casilla, RegionMensaje } from '../../componentes/ui';
import { mensajeDe, pedirApi } from '../../lib/api';
import { AUTORIZACION_DATOS, SEGUIMIENTO_COMERCIAL } from '../../lib/textos';

/**
 * Quien entró con una autorización de datos anterior (o sin ninguna, si lo cargó el admin) la
 * acepta antes de usar el asesor (context/12 B94 punto 20). La API tampoco deja usarlo antes.
 * La casilla del seguimiento comercial es aparte y opcional.
 */
export function AutorizacionPendiente({
  nombre,
  alAceptar,
  alSalir,
}: {
  nombre: string | null;
  alAceptar: () => void;
  alSalir: () => void;
}) {
  const [autoriza, setAutoriza] = useState(false);
  const [seguimiento, setSeguimiento] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCasilla, setErrorCasilla] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const titulo = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    titulo.current?.focus();
  }, []);

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    if (!autoriza) {
      setErrorCasilla('Debe autorizar el tratamiento de sus datos para usar el asesor.');
      return;
    }
    setEnviando(true);
    setError(null);
    try {
      const sesion = await pedirApi<SesionCliente>('autorizacion', {
        cuerpo: {
          autorizaDatos: true,
          versionAutorizacion: AUTORIZACION_DATOS.version,
          aceptaSeguimiento: seguimiento,
          ...(seguimiento ? { versionSeguimiento: SEGUIMIENTO_COMERCIAL.version } : {}),
        },
      });
      if (sesion.estado === 'ACCESO' && !sesion.autorizacionPendiente) alAceptar();
      else alSalir();
    } catch (e) {
      setError(mensajeDe(e));
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={(e) => void enviar(e)} noValidate className="flex max-w-2xl flex-col gap-4">
      <h1 ref={titulo} tabIndex={-1} className="text-2xl font-bold text-indigo outline-none">
        {nombre ? `${nombre}, actualizamos` : 'Actualizamos'} la autorización de datos
      </h1>
      <p className="text-tinta">
        Para seguir usando el asesor, lea y acepte la autorización de tratamiento de datos de
        Interoffice. El seguimiento de comercial es aparte y puede dejarlo sin marcar.
      </p>
      <TextoAutorizacion abierto />
      <Casilla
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
        ayuda={AUTORIZACION_DATOS.resumen}
      />
      <Casilla
        name="aceptaSeguimiento"
        checked={seguimiento}
        onChange={(e) => {
          if (!enviando) setSeguimiento(e.target.checked);
        }}
        etiqueta={SEGUIMIENTO_COMERCIAL.etiqueta}
        ayuda={SEGUIMIENTO_COMERCIAL.texto}
      />
      <RegionMensaje mensaje={error} />
      <div className="flex flex-col gap-3 sm:flex-row">
        <Boton type="submit" grande ocupado={enviando} textoOcupado="Guardando…">
          Aceptar y continuar
        </Boton>
        <Boton type="button" variante="secundario" onClick={alSalir} disabled={enviando}>
          Salir
        </Boton>
      </div>
    </form>
  );
}
