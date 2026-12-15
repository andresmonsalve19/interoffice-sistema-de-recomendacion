'use client';

import { useState } from 'react';
import { useConsulta } from '../lib/datos';
import {
  AYUDA_MODELO,
  esProveedor,
  type ListaModelos,
  NOMBRE_PROVEEDOR,
  OTRO_MODELO,
  vistaCampoModelo,
} from '../lib/ia';
import { Campo, Selector } from './ui';

/**
 * El modelo de un agente: un desplegable con los modelos que la clave guardada del proveedor
 * puede usar (context/12 B79), más «Otro» para escribir uno que no esté. Sin clave, o si el
 * proveedor no da la lista, queda el campo de texto de siempre. El primer control es siempre
 * un `<select>` mientras hay o puede haber lista, para que llegar la lista no lo cambie por otro.
 */
export function CampoModelo({
  etiqueta,
  name,
  proveedor,
  value,
  onChange,
  error,
  ayuda = AYUDA_MODELO,
}: {
  etiqueta: string;
  name: string;
  /** El proveedor elegido en el formulario; vacío si aún no hay. */
  proveedor: string;
  value: string;
  onChange: (modelo: string) => void;
  error: string | null;
  ayuda?: string;
}) {
  const consulta = useConsulta<ListaModelos>(
    esProveedor(proveedor) ? `ia/modelos?proveedor=${proveedor}` : null,
  );
  const [escribir, setEscribir] = useState(false);
  const vista = vistaCampoModelo({
    proveedor,
    datos: consulta.datos,
    falloCarga: consulta.error !== null,
    valor: value,
    escribir,
    ayuda,
  });

  const campoTexto = (props: { etiqueta: string; name: string; ayuda: string }) => (
    <Campo
      etiqueta={props.etiqueta}
      name={props.name}
      maxLength={100}
      autoComplete="off"
      spellCheck={false}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      error={error}
      ayuda={props.ayuda}
    />
  );

  if (vista.tipo === 'texto') {
    return (
      <div className="flex flex-col gap-4">
        {campoTexto({ etiqueta, name, ayuda: vista.ayuda })}
      </div>
    );
  }
  if (vista.tipo === 'espera') {
    return (
      <div className="flex flex-col gap-4">
        <Selector
          etiqueta={etiqueta}
          name={name}
          disabled
          vacia={vista.texto}
          opciones={[]}
          value=""
          error={error}
        />
      </div>
    );
  }

  const nombre = esProveedor(proveedor) ? NOMBRE_PROVEEDOR[proveedor] : '';
  return (
    <div className="flex flex-col gap-4">
      <Selector
        etiqueta={etiqueta}
        name={vista.otro ? `${name}Lista` : name}
        vacia="Elija un modelo"
        opciones={[
          ...vista.modelos.map((modelo) => [modelo, modelo] as const),
          [OTRO_MODELO, 'Otro (escribir el nombre)'] as const,
        ]}
        value={vista.otro ? OTRO_MODELO : value}
        onChange={(e) => {
          const elegido = e.target.value;
          if (elegido === OTRO_MODELO) {
            setEscribir(true);
            onChange('');
          } else {
            setEscribir(false);
            onChange(elegido);
          }
        }}
        error={vista.otro ? null : error}
        ayuda={`Los modelos de conversación que su clave de ${nombre} puede usar.`}
      />
      {vista.otro
        ? campoTexto({ etiqueta: `Nombre del ${etiqueta.toLowerCase()}`, name, ayuda })
        : null}
    </div>
  );
}
