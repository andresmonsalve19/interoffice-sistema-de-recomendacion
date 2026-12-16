'use client';

import { type FormEvent, useId, useRef, useState } from 'react';
import { segmento } from '../lib/api';
import {
  enteroDe,
  ESTADOS_PRODUCTO,
  type EstadoProducto,
  type Inventario,
  LARGO_MAXIMO_MOTIVO,
  LARGO_MAXIMO_NOTA_STOCK,
  problemaInventario,
} from '../lib/catalogo';
import { useEnvio } from '../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../lib/errores';
import { useSesion } from '../lib/sesion';
import { Boton, Campo, RegionMensaje, Selector } from './ui';

const OPCIONES_ESTADO = Object.entries(ESTADOS_PRODUCTO) as [EstadoProducto, string][];

interface Props {
  producto: { id: string; referencia: string } & Pick<Inventario, 'estado' | 'stock'> &
    Partial<Pick<Inventario, 'disponibleDesde' | 'notaStock'>>;
  /** Con fecha de llegada y nota (la ficha); sin ellas, solo estado y stock (la tabla). */
  completo?: boolean;
  alGuardar: (inventario: Inventario) => void;
  alCancelar?: () => void;
}

type Errores = Partial<
  Record<'estado' | 'stock' | 'disponibleDesde' | 'notaStock' | 'motivo', string>
>;

/**
 * Cambia el estado y el stock de un producto (`PUT productos/:id/inventario`). La API deja el
 * movimiento con el motivo, que es opcional (context/12 B24). Las reglas del stock según el
 * estado se revisan antes de enviar, con los mismos mensajes de la API.
 */
export function FormularioInventario({ producto, completo = false, alGuardar, alCancelar }: Props) {
  const { pedir } = useSesion();
  const idTitulo = useId();
  const campoStock = useRef<HTMLInputElement>(null);
  const formulario = useRef<HTMLFormElement>(null);
  const [estado, setEstado] = useState<EstadoProducto>(producto.estado);
  const [stock, setStock] = useState(producto.stock === null ? '' : String(producto.stock));
  const [fecha, setFecha] = useState(producto.disponibleDesde?.slice(0, 10) ?? '');
  const [nota, setNota] = useState(producto.notaStock ?? '');
  const [motivo, setMotivo] = useState('');
  const [errores, setErrores] = useState<Errores>({});
  const [mensaje, setMensaje] = useState<ReturnType<typeof resultadoDeError> | null>(null);
  const { ocupado, ejecutar } = useEnvio();

  function cambiarEstado(nuevo: EstadoProducto) {
    setEstado(nuevo);
    // Lo único que admite cada estado: se completa solo, y se puede corregir.
    if (nuevo === 'AGOTADO') setStock('0');
    else if (nuevo === 'NO_APLICA') setStock('');
    else if (nuevo === 'DISPONIBLE' && stock === '0') setStock('');
  }

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    void ejecutar(async () => {
      setMensaje(null);
      const valorStock = stock.trim() === '' ? null : enteroDe(stock);
      const problema =
        stock.trim() !== '' && valorStock === null
          ? 'El stock es un número entero de unidades, 0 o más.'
          : problemaInventario(estado, valorStock);
      if (problema) {
        setErrores({ stock: problema });
        // El aviso se anuncia aunque el foco ya esté en el campo.
        setMensaje({ texto: 'Revise los campos marcados.', tono: 'error' });
        campoStock.current?.focus();
        return;
      }
      setErrores({});
      try {
        const guardado = await pedir<Inventario>(`productos/${segmento(producto.id)}/inventario`, {
          metodo: 'PUT',
          cuerpo: {
            estado,
            stock: valorStock,
            ...(motivo.trim() ? { motivo: motivo.trim() } : {}),
            // La fecha y la nota solo valen para Agotado o Próximamente: con otro estado, los
            // campos no se ven y se borran, para no guardar lo que el admin no ve.
            ...(completo
              ? estado === 'AGOTADO' || estado === 'PROXIMAMENTE'
                ? { disponibleDesde: fecha || null, notaStock: nota.trim() || null }
                : { disponibleDesde: null, notaStock: null }
              : {}),
          },
        });
        setMotivo('');
        alGuardar(guardado);
      } catch (error) {
        const porCampo = erroresPorCampo(error) as Errores;
        setErrores(porCampo);
        setMensaje(
          Object.keys(porCampo).length > 0
            ? { texto: 'Revise los campos marcados.', tono: 'error' }
            : resultadoDeError(error),
        );
        const primero = Object.keys(porCampo)[0];
        if (primero) formulario.current?.querySelector<HTMLElement>(`[name="${primero}"]`)?.focus();
      }
    });
  }

  return (
    <form
      ref={formulario}
      onSubmit={enviar}
      noValidate
      aria-labelledby={idTitulo}
      className="flex flex-col gap-4"
    >
      {/* En la ficha, la sección ya dice «Inventario» (diseño): el nombre queda para el lector. */}
      <p id={idTitulo} className={completo ? 'sr-only' : 'font-semibold text-tinta'}>
        Inventario de {producto.referencia}
      </p>
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      <div className={completo ? 'flex flex-col gap-3.5' : 'grid gap-4 sm:grid-cols-2'}>
        <Selector
          etiqueta="Estado"
          name="estado"
          opciones={OPCIONES_ESTADO}
          ayuda={
            completo
              ? undefined
              : 'Al cambiarlo, el stock se ajusta solo (agotado: 0; sin inventario: vacío).'
          }
          value={estado}
          onChange={(evento) => cambiarEstado(evento.target.value as EstadoProducto)}
          error={errores.estado ?? null}
        />
        <Campo
          ref={campoStock}
          etiqueta={completo ? 'Unidades' : 'Stock (unidades)'}
          name="stock"
          inputMode="numeric"
          autoComplete="off"
          value={stock}
          onChange={(evento) => setStock(evento.target.value)}
          ayuda={estado === 'NO_APLICA' ? 'Vacío: este producto no lleva inventario.' : undefined}
          error={errores.stock ?? null}
        />
        <div className={completo ? 'contents' : 'sm:col-span-2'}>
          <Campo
            etiqueta={completo ? 'Motivo' : 'Motivo del cambio (opcional)'}
            name="motivo"
            maxLength={LARGO_MAXIMO_MOTIVO}
            value={motivo}
            onChange={(evento) => setMotivo(evento.target.value)}
            ayuda={completo ? undefined : 'Queda en el historial de movimientos del producto.'}
            error={errores.motivo ?? null}
          />
        </div>
        {/* La fecha y la nota solo dicen algo de un producto que no hay (context/12 B94). */}
        {completo && (estado === 'AGOTADO' || estado === 'PROXIMAMENTE') ? (
          <>
            <Campo
              etiqueta="Disponible desde (opcional)"
              name="disponibleDesde"
              type="date"
              value={fecha}
              onChange={(evento) => setFecha(evento.target.value)}
              error={errores.disponibleDesde ?? null}
            />
            <Campo
              etiqueta="Nota de stock (opcional)"
              name="notaStock"
              maxLength={LARGO_MAXIMO_NOTA_STOCK}
              value={nota}
              onChange={(evento) => setNota(evento.target.value)}
              ayuda="Texto libre sobre la existencia, p. ej. cuándo llega más."
              error={errores.notaStock ?? null}
            />
          </>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-3">
        <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
          {completo ? 'Guardar el inventario' : 'Guardar inventario'}
        </Boton>
        {alCancelar ? (
          <Boton
            variante="secundario"
            aria-disabled={ocupado || undefined}
            onClick={() => {
              if (!ocupado) alCancelar();
            }}
          >
            Cancelar
          </Boton>
        ) : null}
      </div>
    </form>
  );
}
