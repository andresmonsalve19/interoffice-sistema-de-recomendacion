'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useRef, useState } from 'react';
import { ENLACE, ENLACE_SUELTO, ErrorCarga } from '../../../../../componentes/tabla';
import { AreaTexto, Aviso, Boton, RegionMensaje } from '../../../../../componentes/ui';
import { ErrorPanel, segmento } from '../../../../../lib/api';
import { useConsulta, useEnvio } from '../../../../../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../../../../../lib/errores';
import { esUuid } from '../../../../../lib/filtros';
import {
  type BorradorCaso,
  type CampoCaso,
  erroresDeLargo,
  LARGOS_CASO,
} from '../../../../../lib/ia';
import { useSesion } from '../../../../../lib/sesion';

export default function PaginaCasoNuevo() {
  return (
    <Suspense fallback={<p className="text-neutral-700">Cargando…</p>}>
      <CasoNuevo />
    </Suspense>
  );
}

function CasoNuevo() {
  const parametros = useSearchParams();
  const conversacion = parametros.get('conversacion') ?? undefined;
  const desdeConversacion = esUuid(conversacion);
  const borrador = useConsulta<BorradorCaso>(
    desdeConversacion ? `ia/casos/borrador?conversacionId=${segmento(conversacion)}` : null,
  );
  const volver = desdeConversacion ? (
    <Link
      href={`/conversaciones/${conversacion}`}
      className={`self-start text-sm ${ENLACE_SUELTO}`}
    >
      Volver a la conversación
    </Link>
  ) : (
    <Link href="/ia/casos" className={`self-start text-sm ${ENLACE_SUELTO}`}>
      Volver a la memoria de casos
    </Link>
  );

  return (
    <div className="flex flex-col gap-6">
      {volver}
      <div>
        <h1 className="text-2xl font-semibold text-neutral-900">Caso exitoso nuevo</h1>
        <p className="mt-1 max-w-3xl text-neutral-700">
          {desdeConversacion
            ? 'El borrador trae lo que escribió el cliente y lo que respondió el asesor, sin los correos, teléfonos ni documentos que se reconocen. Resúmalo en lo esencial.'
            : 'Escriba lo que necesitaba el cliente y cómo se resolvió, en pocas frases.'}
        </p>
      </div>
      <Aviso tono="advertencia" titulo="Antes de guardar">
        <ul className="list-disc pl-5">
          <li>
            Quite los nombres, direcciones y cualquier dato del cliente: el texto va al proveedor de
            IA cada vez que un cliente escribe algo parecido.
          </li>
          <li>
            No escriba precios, descuentos, plazos ni garantías: los precios salen de la lista del
            cliente y las políticas se citan de su fuente.
          </li>
          <li>Guardar pide confirmar su identidad, porque cambia cómo responde el asesor.</li>
        </ul>
      </Aviso>
      {desdeConversacion && borrador.estadoError === 404 ? (
        <p className="text-neutral-700">
          La conversación no existe o el cliente pidió suprimir sus datos: no puede ser un caso.{' '}
          <Link href="/ia/casos/nuevo" className={ENLACE}>
            Escribir un caso a mano
          </Link>
          .
        </p>
      ) : desdeConversacion && !borrador.datos ? (
        borrador.error ? (
          <ErrorCarga mensaje={borrador.error} alReintentar={borrador.recargar} />
        ) : (
          <p role="status" className="text-neutral-700">
            Preparando el borrador…
          </p>
        )
      ) : (
        <Formulario
          conversacionId={desdeConversacion ? conversacion : undefined}
          inicial={borrador.datos ?? { consulta: '', respuesta: '' }}
        />
      )}
    </div>
  );
}

const ETIQUETAS: Record<CampoCaso, string> = {
  consulta: 'Lo que necesitaba el cliente',
  respuesta: 'Cómo se resolvió',
};

function Formulario({
  conversacionId,
  inicial,
}: {
  conversacionId: string | undefined;
  inicial: { consulta: string; respuesta: string };
}) {
  const router = useRouter();
  const { pedir } = useSesion();
  const { ocupado, ejecutar } = useEnvio();
  const [valores, setValores] = useState<Record<CampoCaso, string>>({
    consulta: inicial.consulta,
    respuesta: inicial.respuesta,
  });
  const [errores, setErrores] = useState<Partial<Record<CampoCaso, string>>>({});
  const [mensaje, setMensaje] = useState<{ texto: string; tono: 'error' | 'info' } | null>(null);
  const campos = useRef<Partial<Record<CampoCaso, HTMLDivElement | null>>>({});

  function enfocar(conError: Partial<Record<CampoCaso, string>>) {
    const primero = (Object.keys(LARGOS_CASO) as CampoCaso[]).find((c) => conError[c]);
    if (primero) campos.current[primero]?.querySelector('textarea')?.focus();
  }

  function guardar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const deLargo = erroresDeLargo(valores);
    setErrores(deLargo);
    setMensaje(null);
    if (Object.keys(deLargo).length > 0) {
      enfocar(deLargo);
      return;
    }
    void ejecutar(async () => {
      try {
        await pedir('ia/casos', {
          metodo: 'POST',
          cuerpo: {
            ...(conversacionId ? { conversacionId } : {}),
            consulta: valores.consulta,
            respuesta: valores.respuesta,
          },
          accion: 'guardar el caso exitoso',
        });
        router.push('/ia/casos?guardado=1');
      } catch (falla) {
        const porCampo = erroresPorCampo(falla) as Partial<Record<CampoCaso, string>>;
        const conocidos = Object.fromEntries(
          Object.entries(porCampo).filter(([campo]) => campo in LARGOS_CASO),
        ) as Partial<Record<CampoCaso, string>>;
        setErrores(conocidos);
        setMensaje(
          Object.keys(conocidos).length > 0 && falla instanceof ErrorPanel
            ? { texto: 'Revise los campos marcados.', tono: 'error' }
            : resultadoDeError(falla),
        );
        enfocar(conocidos);
      }
    });
  }

  return (
    <form onSubmit={guardar} noValidate className="flex max-w-3xl flex-col gap-4">
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      {(Object.keys(LARGOS_CASO) as CampoCaso[]).map((campo) => (
        <div
          key={campo}
          ref={(nodo) => {
            campos.current[campo] = nodo;
          }}
        >
          <AreaTexto
            etiqueta={ETIQUETAS[campo]}
            name={campo}
            rows={campo === 'consulta' ? 5 : 10}
            // El corrector del navegador puede mandar el texto a un servicio externo.
            spellCheck={false}
            value={valores[campo]}
            onChange={(e) => {
              const valor = e.target.value;
              setValores((anterior) => ({ ...anterior, [campo]: valor }));
            }}
            error={errores[campo] ?? null}
            ayuda={`${valores[campo].trim().length.toLocaleString('es-CO')} de ${LARGOS_CASO[
              campo
            ].maximo.toLocaleString('es-CO')} caracteres; mínimo ${LARGOS_CASO[campo].minimo}.`}
          />
        </div>
      ))}
      <div className="flex flex-wrap gap-3">
        <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
          Guardar caso
        </Boton>
      </div>
    </form>
  );
}
