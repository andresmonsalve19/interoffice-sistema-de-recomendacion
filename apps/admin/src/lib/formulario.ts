'use client';

import { useState } from 'react';

/**
 * Los valores de un formulario de edición, al día con lo guardado sin volver a montarlo (montarlo
 * otra vez saca el foco del botón «Guardar» y borra lo que la persona escribía en otro
 * formulario de la misma pantalla). Cuando llega otra `version` de los datos (su `updatedAt`):
 * - si el formulario no tenía cambios, o si acaba de guardar (`marcarGuardado`), toma los nuevos;
 * - si tenía cambios sin guardar (otro formulario guardó), los conserva.
 */
export function useValores<T extends object>(inicial: T, version: string) {
  const [valores, setValores] = useState(inicial);
  const [base, setBase] = useState({ version, inicial });
  const [recienGuardado, setRecienGuardado] = useState(false);

  // Ajuste durante el render cuando cambian los datos (patrón de React, sin efecto).
  if (base.version !== version) {
    const sinCambios = iguales(valores, base.inicial);
    setBase({ version, inicial });
    setRecienGuardado(false);
    if (sinCambios || recienGuardado) setValores(inicial);
  }

  function cambiar<K extends keyof T>(campo: K, valor: T[K]) {
    setValores((anterior) => ({ ...anterior, [campo]: valor }));
  }

  return { valores, cambiar, marcarGuardado: () => setRecienGuardado(true) };
}

function iguales<T extends object>(a: T, b: T): boolean {
  const claves = Object.keys(a) as (keyof T)[];
  return claves.length === Object.keys(b).length && claves.every((clave) => a[clave] === b[clave]);
}
