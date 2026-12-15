'use client';

import { useState } from 'react';
import { useConsulta } from '../lib/datos';
import {
  AYUDA_MODELO,
  type ListaModelos,
  NOMBRE_PROVEEDOR,
  OTRO_MODELO,
  type Proveedor,
  PROVEEDORES,
} from '../lib/ia';
import { Campo, Selector } from './ui';

const esProveedor = (valor: string): valor is Proveedor =>
  (PROVEEDORES as readonly string[]).includes(valor);

/**
 * El modelo de un agente: un desplegable con los modelos que la clave guardada del proveedor
 * puede usar (context/12 B79), más «Otro» para escribir uno que no esté. Sin clave, o si el
 * proveedor no da la lista, queda el campo de texto de siempre.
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
  const conProveedor = esProveedor(proveedor);
  const {
    datos,
    error: errorCarga,
    cargando,
  } = useConsulta<ListaModelos>(conProveedor ? `ia/modelos?proveedor=${proveedor}` : null);
  const [escribir, setEscribir] = useState(false);
  const modelos = datos?.estado === 'ok' ? datos.modelos : [];

  const campoTexto = (props: { etiqueta: string; ayuda: string; name: string }) => (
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

  if (!conProveedor) {
    return campoTexto({ etiqueta, name, ayuda: 'Elija primero el proveedor.' });
  }
  if (cargando && datos === null) {
    return campoTexto({ etiqueta, name, ayuda: 'Cargando los modelos del proveedor…' });
  }
  const nombre = NOMBRE_PROVEEDOR[proveedor];
  if (datos?.estado === 'sin_clave') {
    return campoTexto({
      etiqueta,
      name,
      ayuda: `Guarde la clave de ${nombre} para elegir el modelo de una lista. ${ayuda}`,
    });
  }
  if (errorCarga !== null || datos === null || modelos.length === 0) {
    return campoTexto({
      etiqueta,
      name,
      ayuda: `No se pudo leer la lista de modelos de ${nombre}: escriba el nombre. ${ayuda}`,
    });
  }

  // Un modelo guardado que ya no está en la lista se muestra como «Otro», con su nombre.
  const otro = escribir || (value !== '' && !modelos.includes(value));
  return (
    <div className="flex flex-col gap-4">
      <Selector
        etiqueta={etiqueta}
        name={otro ? `${name}Lista` : name}
        vacia="Elija un modelo"
        opciones={[
          ...modelos.map((modelo) => [modelo, modelo] as const),
          [OTRO_MODELO, 'Otro (escribir el nombre)'] as const,
        ]}
        value={otro ? OTRO_MODELO : value}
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
        error={otro ? null : error}
        ayuda={`Los modelos de conversación que su clave de ${nombre} puede usar.`}
      />
      {otro ? campoTexto({ etiqueta: `Nombre del ${etiqueta.toLowerCase()}`, name, ayuda }) : null}
    </div>
  );
}
