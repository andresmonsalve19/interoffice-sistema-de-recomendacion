'use client';

import { diaDeVersion, MARCA_VIGENCIA } from '@interoffice/shared';
import { TextoAsesor } from '../../componentes/texto-asesor';
import { Boton } from '../../componentes/ui';
import { fechaLarga } from '../../lib/formato';
import { seccionesDe } from '../../lib/politica';
import { useTextosLegales } from '../../lib/textos-legales';

/** El texto de la política que rige (Configuración → Clientes y acceso, ADR-051), con su fecha. */
export function Politica() {
  const { textos, recargar } = useTextosLegales();
  if (textos.estado === 'cargando') {
    return (
      <p role="status" className="text-suave">
        Cargando la política…
      </p>
    );
  }
  if (textos.estado === 'error') {
    return (
      <div className="flex flex-col items-start gap-3">
        <p role="alert" className="font-semibold text-error">
          No se pudo cargar la política. {textos.mensaje}
        </p>
        <Boton variante="secundario" onClick={recargar}>
          Intentar de nuevo
        </Boton>
      </div>
    );
  }
  const { version, texto } = textos.textos.politica;
  const vigente = fechaLarga(diaDeVersion(version));
  return (
    <>
      <p className="text-suave">
        Comercializadora Interoffice S.A.S. · Vigente desde el {vigente}.
      </p>
      {seccionesDe(texto.replaceAll(MARCA_VIGENCIA, vigente)).map((seccion, i) => (
        <section key={i} className="flex flex-col gap-2">
          {seccion.titulo ? (
            <h2 className="text-xl font-bold text-indigo">{seccion.titulo}</h2>
          ) : null}
          <TextoAsesor texto={seccion.cuerpo} conAsesores={false} />
        </section>
      ))}
    </>
  );
}
