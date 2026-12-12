'use client';

import { useId, useState } from 'react';
import { Aviso, Boton, FOCO, RegionMensaje } from './ui';

/** Texto del archivo descargable: sin el correo ni el nombre de la cuenta. */
export function textoCodigos(codigos: readonly string[], fecha: Date): string {
  return [
    'Códigos de recuperación del panel de Interoffice',
    `Generados: ${fecha.toISOString().slice(0, 10)}`,
    'Cada código sirve una sola vez. Guárdelos en un lugar seguro.',
    '',
    ...codigos,
    '',
  ].join('\n');
}

/**
 * Los 10 códigos de recuperación, que la API muestra **una sola vez** (docs/03 §11). No se
 * guardan en el navegador: la persona los copia o los descarga y confirma que los guardó.
 */
export function CodigosRecuperacion({
  codigos,
  alContinuar,
  textoContinuar,
}: {
  codigos: readonly string[];
  alContinuar: () => void;
  textoContinuar: string;
}) {
  const idConfirmacion = useId();
  const [guardados, setGuardados] = useState(false);
  const [mensaje, setMensaje] = useState<string | null>(null);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(codigos.join('\n'));
      setMensaje('Códigos copiados. Péguelos en su gestor de contraseñas.');
    } catch {
      setMensaje('No se pudieron copiar. Descárguelos o escríbalos a mano.');
    }
  }

  function descargar() {
    const archivo = new Blob([textoCodigos(codigos, new Date())], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(archivo);
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = 'codigos-recuperacion-interoffice.txt';
    enlace.click();
    // Revocarla en el mismo turno puede cortar la descarga en algunos navegadores.
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
    setMensaje('Archivo descargado. Guárdelo fuera de este equipo y bórrelo de Descargas.');
  }

  return (
    <div className="flex flex-col gap-4">
      <Aviso tono="advertencia" titulo="Se muestran una sola vez">
        Si pierde el teléfono con la app autenticadora, cada código le permite entrar una vez. Los
        códigos anteriores ya no sirven.
      </Aviso>
      <ol
        aria-label="Códigos de recuperación"
        className="grid grid-cols-1 gap-2 rounded-md border border-neutral-300 bg-neutral-50 p-4 font-mono text-base"
      >
        {codigos.map((codigo) => (
          <li key={codigo} className="whitespace-nowrap tracking-wider text-neutral-900">
            {codigo}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-3">
        <Boton variante="secundario" onClick={() => void copiar()}>
          Copiar
        </Boton>
        <Boton variante="secundario" onClick={descargar}>
          Descargar (.txt)
        </Boton>
      </div>
      <RegionMensaje mensaje={mensaje} tono="info" />
      <div className="flex items-start gap-3">
        <input
          id={idConfirmacion}
          type="checkbox"
          checked={guardados}
          onChange={(evento) => setGuardados(evento.target.checked)}
          className={`mt-0.5 h-5 w-5 shrink-0 accent-neutral-900 ${FOCO}`}
        />
        <label htmlFor={idConfirmacion} className="text-base text-neutral-900">
          Guardé los códigos en un lugar seguro.
        </label>
      </div>
      <Boton onClick={alContinuar} disabled={!guardados} ancho>
        {textoContinuar}
      </Boton>
    </div>
  );
}
