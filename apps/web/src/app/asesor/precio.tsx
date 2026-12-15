import { TASA_IVA, type TarjetaProducto } from '@interoffice/shared';
import { fechaLarga, pesos } from '../../lib/formato';

/**
 * El precio de la lista del cliente: el valor sin IVA y «+ IVA 19 %», como en las listas
 * (context/07).
 * El IVA se calcula solo en la cotización (6.3), así la tarjeta y el PDF no pueden diferir por
 * redondeo. Sale de la API, nunca del texto del asesor.
 */
export function Precio({
  tarjeta,
  compacto = false,
}: {
  tarjeta: TarjetaProducto;
  compacto?: boolean;
}) {
  if (tarjeta.precioSinIva === null) {
    return <p className="text-sm font-medium text-tinta">Precio a consultar con comercial</p>;
  }
  return (
    <p className={compacto ? 'font-semibold' : 'font-titulo text-xl font-bold text-tinta'}>
      {pesos(tarjeta.precioSinIva)}{' '}
      <span aria-hidden="true" className="font-sans text-sm font-normal text-suave">
        + IVA {TASA_IVA} %
      </span>
      <span className="sr-only"> más IVA del {TASA_IVA} %</span>
    </p>
  );
}

const ESTADOS: Record<TarjetaProducto['estado'], { texto: string; clase: string } | null> = {
  DISPONIBLE: { texto: 'Disponible', clase: 'border-ok-borde bg-ok-fondo text-ok-texto' },
  AGOTADO: { texto: 'Agotado', clase: 'border-error-borde bg-error-fondo text-error-texto' },
  PROXIMAMENTE: {
    texto: 'Próximamente',
    clase: 'border-aviso-borde bg-aviso-fondo text-aviso-texto',
  },
  // Adicionales que no manejan stock (context/09): no se dice nada.
  NO_APLICA: null,
};

/** El estado con texto (no solo color) y, si llega, la fecha registrada sin prometer entrega. */
export function Estado({ tarjeta }: { tarjeta: TarjetaProducto }) {
  const estado = ESTADOS[tarjeta.estado];
  if (!estado) return null;
  return (
    <span
      className={`inline-flex w-fit items-center rounded-full border px-2 py-0.5 text-xs font-medium ${estado.clase}`}
    >
      {estado.texto}
      {tarjeta.estado === 'PROXIMAMENTE' && tarjeta.disponibleDesde
        ? ` desde el ${fechaLarga(tarjeta.disponibleDesde)}`
        : null}
    </span>
  );
}
