'use client';

import { type FormEvent, useState } from 'react';
import { Boton, Campo, RegionMensaje, Tarjeta } from '../../../componentes/ui';
import { fechaHora } from '../../../lib/catalogo';
import { useConsulta, useEnvio } from '../../../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../../../lib/errores';
import { useValores } from '../../../lib/formulario';
import { useSesion } from '../../../lib/sesion';

/** Lo que devuelve `GET /admin-api/configuracion/comercial`. */
interface AjustesComercial {
  correoCopiaCotizaciones: string | null;
  updatedAt: string | null;
}

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };

const RUTA = 'configuracion/comercial';
const CAMPO = 'correoCopiaCotizaciones';

/** Ajustes del asesor y del panel (por ahora, el correo de comercial; context/12 B4). */
export default function PaginaConfiguracion() {
  const consulta = useConsulta<AjustesComercial>(RUTA);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold text-neutral-900">Configuración</h1>
        <p className="max-w-3xl text-neutral-700">
          Ajustes del asesor y del panel. Guardar un cambio pide confirmar su identidad, y el cambio
          queda en la auditoría con el valor de antes y el de después.
        </p>
      </div>
      <RegionMensaje mensaje={consulta.error} />
      {consulta.datos ? (
        <FormularioComercial ajustes={consulta.datos} alGuardar={consulta.recargar} />
      ) : consulta.error ? null : (
        <p role="status" className="text-neutral-700">
          Cargando la configuración…
        </p>
      )}
    </div>
  );
}

function FormularioComercial({
  ajustes,
  alGuardar,
}: {
  ajustes: AjustesComercial;
  alGuardar: () => void;
}) {
  const { pedir } = useSesion();
  const { valores, cambiar, marcarGuardado } = useValores(
    { correo: ajustes.correoCopiaCotizaciones ?? '' },
    ajustes.updatedAt ?? 'nuevo',
  );
  const [error, setError] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const { ocupado, ejecutar } = useEnvio();

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const campo = evento.currentTarget.querySelector<HTMLElement>(`[name="${CAMPO}"]`);
    void ejecutar(async () => {
      setMensaje(null);
      setError(null);
      const correo = valores.correo.trim();
      if (correo === (ajustes.correoCopiaCotizaciones ?? '')) {
        setMensaje({ texto: 'No hay cambios que guardar.', tono: 'info' });
        return;
      }
      try {
        await pedir(RUTA, {
          metodo: 'PUT',
          cuerpo: { [CAMPO]: correo === '' ? null : correo },
          accion: 'cambiar el correo de comercial',
        });
        marcarGuardado();
        setMensaje({
          texto:
            correo === ''
              ? 'Guardado: las cotizaciones ya no llegan con copia a comercial.'
              : 'Guardado: las cotizaciones nuevas llegan con copia a este correo.',
          tono: 'exito',
        });
        alGuardar();
      } catch (falla) {
        const porCampo = erroresPorCampo(falla)[CAMPO];
        if (porCampo) {
          setError(porCampo);
          setMensaje({ texto: 'Revise el campo marcado.', tono: 'error' });
          // Tras pintar el error: así el lector de pantalla lee el campo con su mensaje.
          requestAnimationFrame(() => campo?.focus());
        } else {
          setMensaje(resultadoDeError(falla));
        }
      }
    });
  }

  return (
    <Tarjeta className="max-w-2xl">
      <form onSubmit={enviar} noValidate className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold text-neutral-900">Empresa y contacto</h2>
        <Campo
          etiqueta="Correo de comercial (opcional)"
          name={CAMPO}
          type="email"
          inputMode="email"
          autoComplete="off"
          spellCheck={false}
          maxLength={254}
          value={valores.correo}
          onChange={(e) => cambiar('correo', e.target.value)}
          ayuda="Recibe una copia oculta de cada cotización que el asesor envía al cliente, con el PDF. Si lo deja vacío, la cotización le llega solo al cliente."
          error={error}
        />
        <div className="flex flex-wrap items-center gap-3">
          <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
            Guardar los cambios
          </Boton>
          {ajustes.updatedAt ? (
            <p className="text-sm text-neutral-700">Cambiado el {fechaHora(ajustes.updatedAt)}</p>
          ) : null}
        </div>
        <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      </form>
    </Tarjeta>
  );
}
