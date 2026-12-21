'use client';

import { type FormEvent, useRef, useState } from 'react';
import type { Lista } from '../lib/catalogo';
import { useEnvio } from '../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../lib/errores';
import { useSesion } from '../lib/sesion';
import { Dialogo } from './dialogo';
import { valorDe } from './tabla';
import { AreaTexto, Boton, Campo, RegionMensaje } from './ui';

/**
 * «Nueva lista» (ADR-051): el usuario crea las que quiera. El número lo pone la API (el siguiente)
 * y nace vacía: los precios se cargan por Excel o uno a uno. La página le cambia la `key` al abrirlo.
 */
export function NuevaLista({
  abierto,
  alCerrar,
  alCrear,
}: {
  abierto: boolean;
  alCerrar: () => void;
  alCrear: (lista: Lista) => void;
}) {
  const { pedir } = useSesion();
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [mensaje, setMensaje] = useState<string | null>(null);
  const { ocupado, ejecutar } = useEnvio();
  const cuerpo = useRef<HTMLDivElement>(null);

  function marcar(encontrados: Record<string, string>) {
    setErrores(encontrados);
    requestAnimationFrame(() =>
      cuerpo.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
    );
  }

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const datos = new FormData(evento.currentTarget);
    void ejecutar(async () => {
      setMensaje(null);
      const nombre = valorDe(datos, 'nombre');
      if (!nombre) {
        marcar({ nombre: 'Escriba el nombre de la lista.' });
        return;
      }
      setErrores({});
      try {
        const lista = await pedir<Lista>('listas', {
          metodo: 'POST',
          cuerpo: {
            nombre,
            vigencia: valorDe(datos, 'vigencia') || null,
            descripcion: valorDe(datos, 'descripcion') || null,
          },
        });
        alCrear(lista);
      } catch (falla) {
        const porCampo = erroresPorCampo(falla);
        if (Object.keys(porCampo).length > 0) marcar(porCampo);
        else setMensaje(resultadoDeError(falla).texto);
      }
    });
  }

  return (
    <Dialogo
      abierto={abierto}
      alCerrar={alCerrar}
      icono="agregar"
      titulo="Nueva lista de precios"
      descripcion="Empieza sin precios: después los carga desde Excel o los escribe uno a uno. El número lo pone el sistema."
      alEnviar={enviar}
      ocupado={ocupado}
      pie={
        <>
          <Boton
            variante="secundario"
            onClick={() => {
              if (!ocupado) alCerrar();
            }}
            aria-disabled={ocupado || undefined}
          >
            Cancelar
          </Boton>
          <Boton type="submit" ocupado={ocupado} textoOcupado="Creando…">
            Crear lista
          </Boton>
        </>
      }
    >
      <div ref={cuerpo} className="contents">
        <Campo
          etiqueta="Nombre"
          name="nombre"
          required
          autoComplete="off"
          maxLength={100}
          ayuda="Solo se ve en el panel, por ejemplo «Mayoristas»."
          error={errores['nombre'] ?? null}
        />
        <Campo
          etiqueta="Vigencia (opcional)"
          name="vigencia"
          autoComplete="off"
          maxLength={50}
          ayuda="Como viene en el Excel, p. ej. «ABRIL 2026»."
          error={errores['vigencia'] ?? null}
        />
        <AreaTexto
          etiqueta="Descripción (opcional)"
          name="descripcion"
          rows={2}
          maxLength={300}
          error={errores['descripcion'] ?? null}
        />
        <RegionMensaje mensaje={mensaje} />
      </div>
    </Dialogo>
  );
}
