'use client';

import { type FormEvent, useRef, useState } from 'react';
import { segmento } from '../lib/api';
import {
  type Categoria,
  enteroDe,
  ESTADOS_PRODUCTO,
  type EstadoProducto,
  type Lista,
  problemaInventario,
  problemaPrecio,
  TIPOS_PRODUCTO,
} from '../lib/catalogo';
import { erroresPorCampo, resultadoDeError } from '../lib/errores';
import { useSesion } from '../lib/sesion';
import { CampoImagen } from './campo-imagen';
import { Dialogo } from './dialogo';
import { valorDe } from './tabla';
import { AreaTexto, Boton, Campo, Casilla, RegionMensaje, Selector } from './ui';

/** Ayuda del stock según el estado, como el diseño. */
const AYUDA_STOCK: Record<EstadoProducto, string> = {
  DISPONIBLE: 'Mayor que 0.',
  AGOTADO: 'Un producto agotado tiene stock 0.',
  PROXIMAMENTE: '',
  NO_APLICA: '',
};

type Errores = Record<string, string>;

/** Las listas 1 y 2 piden el precio; en las que crea el usuario se puede poner después (ADR-051). */
function esOpcional(lista: Lista): boolean {
  return lista.numero > 2;
}

/**
 * «Nuevo producto» (diseño de PanelProductos): uno a la vez, con sus precios en cada lista
 * (`POST productos` con `precios`, ADR-040). Para muchos, la importación de Excel. Todo queda en
 * la auditoría. La imagen se sube enseguida de crearlo: si falla, el producto queda creado y se
 * dice que falta. La página le cambia la `key` al abrirlo:
 * así cada vez empieza vacío.
 */
export function NuevoProducto({
  abierto,
  categorias,
  listas,
  alCerrar,
  alCrear,
}: {
  abierto: boolean;
  categorias: readonly Categoria[];
  listas: readonly Lista[];
  alCerrar: () => void;
  /** `falloImagen`: el producto quedó creado, pero su imagen no se pudo subir. */
  alCrear: (producto: { id: string; referencia: string }, falloImagen: string | null) => void;
}) {
  const { pedir } = useSesion();
  const [estado, setEstado] = useState<EstadoProducto>('DISPONIBLE');
  const [errores, setErrores] = useState<Errores>({});
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [imagen, setImagen] = useState<File | null>(null);
  const [enviando, setEnviando] = useState<false | 'producto' | 'imagen'>(false);
  const enviandoRef = useRef(false);
  const cuerpo = useRef<HTMLDivElement>(null);

  function enfocar(campos: string[]) {
    const primero = campos[0];
    if (!primero) return;
    requestAnimationFrame(() =>
      cuerpo.current?.querySelector<HTMLElement>(`[name="${primero}"]`)?.focus(),
    );
  }

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviandoRef.current) return;
    const datos = new FormData(evento.currentTarget);
    const locales: Errores = {};
    const referencia = valorDe(datos, 'referencia');
    const nombre = valorDe(datos, 'nombre');
    const descripcion = valorDe(datos, 'descripcion');
    const categoriaId = valorDe(datos, 'categoriaId');
    if (!referencia) locales['referencia'] = 'Escriba la referencia.';
    if (!nombre) locales['nombre'] = 'Escriba el nombre.';
    if (!categoriaId) locales['categoriaId'] = 'Elija la categoría.';
    const textoStock = valorDe(datos, 'stock');
    const stock = estado === 'NO_APLICA' ? null : enteroDe(textoStock);
    const problemaStock =
      estado !== 'NO_APLICA' && textoStock !== '' && stock === null
        ? problemaInventario(estado, null)
        : problemaInventario(estado, stock);
    if (problemaStock) locales['stock'] = problemaStock;
    const precios = listas.flatMap((lista) => {
      const escrito = valorDe(datos, `precio-${lista.id}`);
      if (escrito === '' && esOpcional(lista)) return [];
      const precio = enteroDe(escrito);
      const problema = problemaPrecio(precio);
      if (problema) locales[`precio-${lista.id}`] = problema;
      return [{ listaId: lista.id, precio: precio ?? 0 }];
    });
    if (!descripcion) locales['descripcion'] = 'Escriba la descripción.';
    setErrores(locales);
    if (Object.keys(locales).length > 0) {
      // Cada campo dice su error y el foco va al primero: un resumen abajo quedaría tapado por el pie.
      setMensaje(null);
      enfocar(Object.keys(locales));
      return;
    }
    enviandoRef.current = true;
    setEnviando('producto');
    setMensaje(null);
    try {
      const creado = await pedir<{ id: string; referencia: string }>('productos', {
        metodo: 'POST',
        cuerpo: {
          referencia,
          nombre,
          codigo: valorDe(datos, 'codigo') || null,
          tipo: valorDe(datos, 'tipo'),
          categoriaId,
          estado,
          stock,
          descripcion,
          activo: datos.get('activo') === 'on',
          precios,
        },
      });
      let falloImagen: string | null = null;
      if (imagen) {
        setEnviando('imagen');
        try {
          await pedir(`productos/${segmento(creado.id)}/imagenes`, {
            metodo: 'POST',
            archivo: { datos: imagen, tipo: imagen.type },
          });
        } catch (fallo) {
          falloImagen = resultadoDeError(fallo).texto;
        }
      }
      alCrear(creado, falloImagen);
    } catch (fallo) {
      // La API marca un precio como `precios.<id de la lista>`; aquí el campo es `precio-<id>`.
      const porCampo = Object.fromEntries(
        Object.entries(erroresPorCampo(fallo)).map(([campo, texto]) => [
          campo.startsWith('precios.') ? `precio-${campo.slice('precios.'.length)}` : campo,
          texto,
        ]),
      );
      setErrores(porCampo);
      setMensaje(Object.keys(porCampo).length > 0 ? null : resultadoDeError(fallo).texto);
      enfocar(Object.keys(porCampo));
    } finally {
      enviandoRef.current = false;
      setEnviando(false);
    }
  }

  return (
    <Dialogo
      abierto={abierto}
      alCerrar={alCerrar}
      tamano="ancho"
      icono="agregar"
      titulo="Nuevo producto"
      descripcion="Para uno a la vez. Para muchos, use Importar desde Excel. Queda en la auditoría."
      alEnviar={(evento) => void enviar(evento)}
      ocupado={enviando !== false}
      pie={
        <>
          <Boton
            variante="secundario"
            // Mientras crea no cierra: si la API falla, el error tiene que verse.
            onClick={() => {
              if (!enviandoRef.current) alCerrar();
            }}
            aria-disabled={enviando !== false || undefined}
          >
            Cancelar
          </Boton>
          <Boton
            type="submit"
            ocupado={enviando !== false}
            textoOcupado={enviando === 'imagen' ? 'Subiendo la imagen…' : 'Creando…'}
          >
            Crear producto
          </Boton>
        </>
      }
    >
      <div ref={cuerpo} className="contents">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3.5">
          <Campo
            etiqueta="Referencia"
            name="referencia"
            required
            autoComplete="off"
            maxLength={150}
            ayuda="Como aparece en la lista de precios."
            error={errores['referencia'] ?? null}
          />
          <Campo
            etiqueta="Nombre"
            name="nombre"
            required
            autoComplete="off"
            maxLength={200}
            error={errores['nombre'] ?? null}
          />
          <Campo
            etiqueta="Código (opcional)"
            name="codigo"
            autoComplete="off"
            maxLength={50}
            ayuda="Vacío para los adicionales sin código."
            error={errores['codigo'] ?? null}
          />
          <Selector
            etiqueta="Tipo"
            name="tipo"
            defaultValue="SILLA"
            opciones={Object.entries(TIPOS_PRODUCTO)}
            error={errores['tipo'] ?? null}
          />
          <Selector
            etiqueta="Categoría"
            name="categoriaId"
            defaultValue={categorias[0]?.id ?? ''}
            opciones={categorias.map((categoria) => [categoria.id, categoria.nombre] as const)}
            error={errores['categoriaId'] ?? null}
          />
          <Selector
            etiqueta="Estado"
            name="estado"
            value={estado}
            onChange={(evento) => setEstado(evento.target.value as EstadoProducto)}
            opciones={Object.entries(ESTADOS_PRODUCTO)}
            error={errores['estado'] ?? null}
          />
          {estado === 'NO_APLICA' ? null : (
            <Campo
              etiqueta="Unidades en stock"
              name="stock"
              inputMode="numeric"
              required
              autoComplete="off"
              ayuda={AYUDA_STOCK[estado] || undefined}
              error={errores['stock'] ?? null}
            />
          )}
          {listas.map((lista) => (
            <Campo
              key={lista.id}
              etiqueta={`Precio lista ${lista.numero}, sin IVA${esOpcional(lista) ? ' (opcional)' : ''}`}
              name={`precio-${lista.id}`}
              inputMode="numeric"
              required={!esOpcional(lista)}
              autoComplete="off"
              error={errores[`precio-${lista.id}`] ?? errores['precios'] ?? null}
            />
          ))}
        </div>
        <AreaTexto
          etiqueta="Descripción"
          name="descripcion"
          rows={2}
          required
          maxLength={2000}
          ayuda="La IA la lee para recomendar: medidas, materiales, mecanismo y para quién sirve."
          error={errores['descripcion'] ?? null}
        />
        <CampoImagen imagen={imagen} alCambiar={setImagen} soloLectura={enviando !== false} />
        <Casilla etiqueta="Visible para clientes y para la IA" name="activo" defaultChecked />
        <RegionMensaje mensaje={mensaje} />
      </div>
    </Dialogo>
  );
}
