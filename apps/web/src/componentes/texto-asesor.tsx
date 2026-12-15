import { Fragment, useMemo } from 'react';
import { bloques, type Tramo } from '../lib/formato';

function Linea({ tramos }: { tramos: Tramo[] }) {
  return tramos.map((t, i) =>
    t.negrita ? (
      <strong key={i} className="font-semibold">
        {t.texto}
      </strong>
    ) : (
      <Fragment key={i}>{t.texto}</Fragment>
    ),
  );
}

/**
 * El texto del asesor con párrafos, listas y negrita. Sin `dangerouslySetInnerHTML` ni enlaces:
 * React escapa todo lo que escribe el modelo.
 */
export function TextoAsesor({ texto }: { texto: string }) {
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
                  <Linea tramos={linea} />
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
                <Linea tramos={item} />
              </li>
            ))}
          </Lista>
        );
      })}
    </div>
  );
}
