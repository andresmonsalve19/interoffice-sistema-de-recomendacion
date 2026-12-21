import { Fragment, useMemo } from 'react';
import { bloques, type Tramo } from '../lib/formato';
import { TextoConAsesores } from './asesores';

function Linea({ tramos, conAsesores }: { tramos: Tramo[]; conAsesores: boolean }) {
  return tramos.map((t, i) => {
    const texto = conAsesores ? <TextoConAsesores texto={t.texto} /> : t.texto;
    return t.negrita ? (
      <strong key={i} className="font-semibold">
        {texto}
      </strong>
    ) : (
      <Fragment key={i}>{texto}</Fragment>
    );
  });
}

/**
 * El texto del asesor con párrafos, listas y negrita. Sin `dangerouslySetInnerHTML`: React escapa
 * todo lo que escribe el modelo. El único enlace lo pone la web: donde Offi escribe el teléfono de
 * un asesor va «Hablar con …», que abre su WhatsApp (ADR-051).
 */
export function TextoAsesor({
  texto,
  conAsesores = true,
}: {
  texto: string;
  /** `false` en la política de datos: ahí el número se escribe. */
  conAsesores?: boolean;
}) {
  // Mientras llega la respuesta solo cambia el último texto: los demás no se vuelven a analizar.
  const lista = useMemo(() => bloques(texto), [texto]);
  return (
    <div className="flex flex-col gap-3 break-words">
      {lista.map((bloque, i) => {
        if (bloque.tipo === 'parrafo') {
          return (
            <p key={i}>
              {bloque.lineas.map((linea, j) => (
                <Fragment key={j}>
                  {j > 0 ? <br /> : null}
                  <Linea tramos={linea} conAsesores={conAsesores} />
                </Fragment>
              ))}
            </p>
          );
        }
        const Lista = bloque.ordenada ? 'ol' : 'ul';
        return (
          <Lista
            key={i}
            className={`flex flex-col gap-1 pl-6 ${bloque.ordenada ? 'list-decimal' : 'list-disc'}`}
          >
            {bloque.items.map((item, j) => (
              <li key={j}>
                <Linea tramos={item} conAsesores={conAsesores} />
              </li>
            ))}
          </Lista>
        );
      })}
    </div>
  );
}
