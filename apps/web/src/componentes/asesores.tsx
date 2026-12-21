'use client';

import {
  type AsesorComercial,
  enlaceTelefono,
  enlaceWhatsApp,
  hablarCon,
  mensajeWhatsApp,
  numeroVisible,
  partirPorAsesores,
} from '@interoffice/shared';
import { createContext, Fragment, type ReactNode, useContext, useMemo } from 'react';
import { useAjustes } from '../lib/ajustes';
import { useCelular } from '../lib/celular';
import { FOCO } from './ui';

/** Lo del cliente que va en el mensaje de WhatsApp; sin sesión, nada. */
export interface ClienteContacto {
  nombre: string | null;
  /** El número de la última cotización de esta visita. */
  cotizacion: number | null;
}

/** El cliente de la sesión, para los enlaces de WhatsApp que van dentro del chat. */
export const ClienteDelContacto = createContext<ClienteContacto | null>(null);

const ENLACE = `rounded-sm text-marino underline underline-offset-2 hover:text-indigo-osc ${FOCO}`;

/**
 * «Hablar con Ana Pérez»: abre WhatsApp con ese asesor y el mensaje ya escrito (ADR-051). No
 * muestra el número. Un asesor sin nombre dice «Hablar con un asesor»; el lector de pantalla los
 * distingue por su lugar.
 */
export function EnlaceHablarCon({
  asesor,
  className = ENLACE,
  children,
}: {
  asesor: AsesorComercial;
  className?: string;
  children?: ReactNode;
}) {
  const cliente = useContext(ClienteDelContacto);
  const { textoWhatsapp } = useAjustes().contacto;
  const celular = useCelular();
  const cotizacion = cliente?.cotizacion ?? null;
  const texto = mensajeWhatsApp(textoWhatsapp, {
    nombre: cliente?.nombre ?? null,
    cotizacion: cotizacion === null ? null : numeroVisible(cotizacion),
  });
  const lugar = useLugar(asesor);
  return (
    <a
      className={className}
      // En el computador, WhatsApp Web; en el celular, la aplicación (ADR-050).
      href={enlaceWhatsApp(asesor.telefono, { texto, web: !celular })}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${hablarCon(asesor)}${lugar} por WhatsApp (se abre en otra pestaña)`}
    >
      {children}
      {hablarCon(asesor)}
    </a>
  );
}

/** «Llamar», sin mostrar el número: el lector de pantalla dice a quién. */
export function EnlaceLlamar({
  asesor,
  className = ENLACE,
  children,
}: {
  asesor: AsesorComercial;
  className?: string;
  children?: ReactNode;
}) {
  const lugar = useLugar(asesor);
  return (
    <a
      className={className}
      href={enlaceTelefono(asesor.telefono)}
      aria-label={`Llamar a ${asesor.nombre ?? `un asesor${lugar}`}`}
    >
      {children}
      Llamar
    </a>
  );
}

/** «, 2 de 3,» si hay varios asesores sin nombre; si no, nada. */
function useLugar(asesor: AsesorComercial): string {
  const { asesores } = useAjustes().contacto;
  if (asesor.nombre !== null) return '';
  const sinNombre = asesores.filter((a) => a.nombre === null);
  if (sinNombre.length < 2) return '';
  const lugar = sinNombre.findIndex((a) => a.telefono === asesor.telefono);
  return `, ${lugar + 1} de ${sinNombre.length},`;
}

/** Un texto en el que cada teléfono de un asesor se cambia por su enlace «Hablar con …». */
export function TextoConAsesores({ texto }: { texto: string }) {
  const { asesores } = useAjustes().contacto;
  const tramos = useMemo(() => partirPorAsesores(texto, asesores), [texto, asesores]);
  return tramos.map((tramo, i) =>
    tramo.tipo === 'texto' ? (
      <Fragment key={i}>{tramo.texto}</Fragment>
    ) : (
      <EnlaceHablarCon key={i} asesor={tramo.asesor} />
    ),
  );
}
