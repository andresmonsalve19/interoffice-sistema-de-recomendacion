import { useEffect } from 'react';

/**
 * El título de la pestaña en una ficha (`Nombre · Sección · Admin Interoffice`): el layout de la
 * sección solo conoce la sección. Al salir, deja el título que había.
 */
export function useTitulo(nombre: string | null, seccion: string) {
  useEffect(() => {
    if (!nombre) return;
    const anterior = document.title;
    document.title = `${nombre} · ${seccion} · Admin Interoffice`;
    return () => {
      document.title = anterior;
    };
  }, [nombre, seccion]);
}
