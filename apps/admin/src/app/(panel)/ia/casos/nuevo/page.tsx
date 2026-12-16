'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useEffect, useRef, useState } from 'react';
import { ENLACE, ENLACE_SUELTO, ErrorCarga } from '../../../../../componentes/tabla';
import { AreaTexto, Aviso, Boton, Casilla, RegionMensaje } from '../../../../../componentes/ui';
import { ErrorPanel, segmento } from '../../../../../lib/api';
import { fechaLarga, numero } from '../../../../../lib/catalogo';
import { useConsulta, useEnvio } from '../../../../../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../../../../../lib/errores';
import { esUuid } from '../../../../../lib/filtros';
import {
  AVISO_PROPUESTAS_CASO,
  type BorradorCaso,
  type CampoCaso,
  erroresDeLargo,
  LARGOS_CASO,
  type ListadoCasos,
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
  // Solo para avisar antes de escribir: el tope lo hace cumplir la API al guardar.
  const activos = useConsulta<ListadoCasos>('ia/casos?estado=ACTIVO');
  const lleno = activos.datos !== null && activos.datos.activos >= activos.datos.maximoActivos;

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
  const aMano = (
    <Link href="/ia/casos/nuevo" className={ENLACE}>
      Escribir un caso a mano
    </Link>
  );

  let contenido;
  if (lleno) {
    contenido = (
      <Aviso tono="advertencia" titulo="La memoria está llena">
        Ya hay {activos.datos?.activos.toLocaleString('es-CO')} casos activos, el máximo. Retire uno
        en la{' '}
        <Link href="/ia/casos?estado=ACTIVO" className={ENLACE}>
          memoria de casos
        </Link>{' '}
        antes de guardar otro.
      </Aviso>
    );
  } else if (desdeConversacion && borrador.estadoError === 404) {
    // La API dice si no existe, si se suprimió o si ya cumplió los 90 días (ADR-037).
    contenido = (
      <p className="text-neutral-700">
        {borrador.error ??
          'La conversación no existe o el cliente pidió suprimir sus datos: no puede ser un caso.'}{' '}
        {aMano}.
      </p>
    );
  } else if (
    desdeConversacion &&
    (borrador.estadoError === 403 || borrador.estadoError === 409) &&
    borrador.error
  ) {
    // 403: guardar desde una conversación está apagado. 409: es una conversación de evaluación.
    contenido = (
      <p className="text-neutral-700">
        {borrador.error} {aMano}.
      </p>
    );
  } else if (desdeConversacion && !borrador.datos) {
    contenido = borrador.error ? (
      <ErrorCarga mensaje={borrador.error} alReintentar={borrador.recargar} />
    ) : null;
  } else {
    contenido = (
      <Formulario
        conversacionId={desdeConversacion ? conversacion : undefined}
        inicial={borrador.datos ?? { consulta: '', respuesta: '', cortado: false }}
      />
    );
  }
  const preparando = desdeConversacion && !lleno && !borrador.datos && !borrador.error;
  // Va en «Antes de guardar», con lo demás que hay que saber (un solo aviso).
  const datosBorrado = desdeConversacion ? borrador.datos : null;
  const borradoEl = datosBorrado ? fechaLarga(datosBorrado.borraEl) : '';

  return (
    <div className="flex flex-col gap-6">
      {volver}
      <div>
        <h1 className="text-2xl font-semibold text-neutral-900">Nuevo caso exitoso</h1>
        <p className="mt-1 max-w-3xl text-neutral-700">
          {desdeConversacion
            ? 'El borrador trae lo que escribió el cliente y lo que respondió el asesor, sin los correos, teléfonos ni documentos que se reconocen. Resúmalo en lo esencial con sus palabras.'
            : 'Escriba lo que necesitaba el cliente y cómo se resolvió, en pocas frases.'}
        </p>
      </div>
      <Aviso tono="advertencia" titulo="Antes de guardar">
        <ul className="list-disc pl-5">
          <li>
            Quite los nombres de personas y empresas, las direcciones y cualquier dato del cliente:
            el texto va al proveedor de IA cada vez que un cliente escribe algo parecido.
          </li>
          <li>
            No escriba precios, descuentos, plazos ni garantías: los precios salen de la lista del
            cliente y las políticas se citan de su fuente.
          </li>
          <li>Guardar pide confirmar su identidad, porque cambia cómo responde el asesor.</li>
          <li>{AVISO_PROPUESTAS_CASO}</li>
          {datosBorrado && borradoEl ? (
            <li>
              <strong className="font-semibold">Este caso se borra el {borradoEl}</strong>, con su
              conversación, cuando la conversación cumpla {numero(datosBorrado.diasRetencion)} días.
              Para conservarlo más tiempo, copie el texto y guárdelo desde {aMano}: los escritos a
              mano no se borran.
            </li>
          ) : null}
          {desdeConversacion ? null : (
            <li>
              Un caso escrito a mano no queda atado a ningún cliente: si un cliente pide suprimir
              sus datos, este caso no se borra solo. Por eso no debe llevar nada que lo identifique.
            </li>
          )}
        </ul>
      </Aviso>
      {/* Región fija: se anuncia cuando aparece el texto, no cuando se monta. */}
      <p role="status" className="text-neutral-700">
        {preparando ? 'Preparando el borrador…' : ''}
      </p>
      {contenido}
    </div>
  );
}

const ETIQUETAS: Record<CampoCaso, string> = {
  consulta: 'Lo que necesitaba el cliente',
  respuesta: 'Cómo se resolvió',
};

type Errores = Partial<Record<CampoCaso | 'revisado', string>>;

function sinError(errores: Errores, campo: keyof Errores): Errores {
  const resto = { ...errores };
  delete resto[campo];
  return resto;
}

function Formulario({
  conversacionId,
  inicial,
}: {
  conversacionId: string | undefined;
  inicial: { consulta: string; respuesta: string; cortado: boolean };
}) {
  const router = useRouter();
  const { pedir } = useSesion();
  const { ocupado, ejecutar } = useEnvio();
  const [valores, setValores] = useState<Record<CampoCaso, string>>({
    consulta: inicial.consulta,
    respuesta: inicial.respuesta,
  });
  const [revisado, setRevisado] = useState(false);
  const [errores, setErrores] = useState<Errores>({});
  const [mensaje, setMensaje] = useState<{ texto: string; tono: 'error' | 'info' } | null>(null);
  const [guardado, setGuardado] = useState(false);
  const formulario = useRef<HTMLFormElement>(null);
  const sucio =
    !guardado && (valores.consulta !== inicial.consulta || valores.respuesta !== inicial.respuesta);

  // Cerrar la pestaña o recargar con texto sin guardar: el navegador pregunta antes.
  useEffect(() => {
    if (!sucio) return;
    const avisar = (evento: BeforeUnloadEvent) => evento.preventDefault();
    window.addEventListener('beforeunload', avisar);
    return () => window.removeEventListener('beforeunload', avisar);
  }, [sucio]);

  function enfocar(conError: Errores) {
    const orden: (keyof Errores)[] = [...(Object.keys(LARGOS_CASO) as CampoCaso[]), 'revisado'];
    const primero = orden.find((c) => conError[c]);
    if (primero) formulario.current?.querySelector<HTMLElement>(`[name="${primero}"]`)?.focus();
  }

  function guardar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const antes: Errores = erroresDeLargo(valores);
    if (!revisado) antes.revisado = 'Confirme que revisó el texto antes de guardarlo.';
    setErrores(antes);
    if (Object.keys(antes).length > 0) {
      setMensaje({ texto: 'Revise los campos marcados.', tono: 'error' });
      enfocar(antes);
      return;
    }
    setMensaje(null);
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
        setGuardado(true);
        router.push('/ia/casos?guardado=1');
      } catch (falla) {
        const porCampo = erroresPorCampo(falla);
        const conocidos = Object.fromEntries(
          Object.entries(porCampo).filter(([campo]) => campo in LARGOS_CASO),
        ) as Errores;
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
    <form ref={formulario} onSubmit={guardar} noValidate className="flex max-w-3xl flex-col gap-4">
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      {inicial.cortado ? (
        <Aviso tono="info" titulo="El borrador no trae toda la conversación">
          Trae solo los mensajes más recientes, o alguno quedó cortado en el máximo de caracteres.
          Si lo esencial pasó antes, escríbalo con sus palabras.
        </Aviso>
      ) : null}
      {(Object.keys(LARGOS_CASO) as CampoCaso[]).map((campo) => (
        <AreaTexto
          key={campo}
          etiqueta={ETIQUETAS[campo]}
          name={campo}
          required
          rows={campo === 'consulta' ? 5 : 10}
          // El corrector del navegador puede mandar el texto a un servicio externo.
          spellCheck={false}
          value={valores[campo]}
          onChange={(e) => {
            const valor = e.target.value;
            setValores((anterior) => ({ ...anterior, [campo]: valor }));
            if (errores[campo]) setErrores((anterior) => sinError(anterior, campo));
          }}
          error={errores[campo] ?? null}
          ayuda={`${valores[campo].trim().length.toLocaleString('es-CO')} de ${LARGOS_CASO[
            campo
          ].maximo.toLocaleString('es-CO')} caracteres; mínimo ${LARGOS_CASO[campo].minimo}.`}
        />
      ))}
      <Casilla
        etiqueta="Revisé que el texto no tiene nombres de personas o empresas, direcciones ni otros datos del cliente."
        name="revisado"
        required
        checked={revisado}
        onChange={(e) => {
          setRevisado(e.target.checked);
          if (errores.revisado) setErrores((anterior) => sinError(anterior, 'revisado'));
        }}
        error={errores.revisado ?? null}
      />
      <div className="flex flex-wrap gap-3">
        <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
          Guardar caso
        </Boton>
      </div>
    </form>
  );
}
