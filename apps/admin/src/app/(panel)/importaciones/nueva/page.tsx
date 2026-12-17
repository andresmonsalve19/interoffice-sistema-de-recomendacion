'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/**
 * El asistente vive en /importaciones desde el rediseño (docs/11 etapa 4); esta dirección queda
 * para los enlaces guardados. De cliente, como todo el panel (docs/03 §17).
 */
export default function NuevaImportacion() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/importaciones');
  }, [router]);
  return (
    <p role="status" className="text-suave">
      Abriendo Importaciones…
    </p>
  );
}
