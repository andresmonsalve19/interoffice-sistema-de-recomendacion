'use client';

import Link from 'next/link';
import { type FormEvent, useRef, useState } from 'react';
import {
  type ClienteGuardado,
  type Lista,
  TIPOS_CLIENTE,
  type TipoCliente,
  type TipoDocumento,
} from '../lib/catalogo';
import { erroresPorCampo, resultadoDeError } from '../lib/errores';
import { useSesion } from '../lib/sesion';
import { Dialogo } from './dialogo';
import { ENLACE, valorDe } from './tabla';
import { Boton, Campo, Casilla, RegionMensaje, Selector } from './ui';

type Errores = Record<string, string>;

/** Los documentos de una persona natural, como el diseño: la cédula primero. */
const DOCUMENTOS_PERSONA: readonly (readonly [TipoDocumento, string])[] = [
  ['CC', 'CC · Cédula de ciudadanía'],
  ['CE', 'CE · Cédula de extranjería'],
  ['NIT', 'NIT'],
];

/**
 * «Nuevo cliente» (diseño de PanelClientes): uno a la vez (`POST clientes`). Para muchos, la
 * importación de Excel. La API revisa el DV contra el NIT y que una empresa use NIT; aquí solo se
 * revisa que no falte nada. La página le cambia la `key` al abrirlo: así cada vez empieza vacío.
 */
export function NuevoCliente({
  abierto,
  listas,
  alCerrar,
  alCrear,
}: {
  abierto: boolean;
  listas: readonly Lista[];
  alCerrar: () => void;
  alCrear: (cliente: ClienteGuardado) => void;
}) {
  const { pedir } = useSesion();
  const [tipo, setTipo] = useState<TipoCliente>('EMPRESA');
  // Solo cuenta para una persona natural (la empresa va fija con NIT): empieza en cédula.
  const [tipoDoc, setTipoDoc] = useState<TipoDocumento>('CC');
  const [errores, setErrores] = useState<Errores>({});
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const enviandoRef = useRef(false);
  const cuerpo = useRef<HTMLDivElement>(null);
  // Una empresa se identifica con NIT (la API lo exige): el selector queda fijo.
  const documento: TipoDocumento = tipo === 'EMPRESA' ? 'NIT' : tipoDoc;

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
    const nombre = valorDe(datos, 'nombre');
    const numero = valorDe(datos, 'documento');
    const dv = valorDe(datos, 'dv');
    const correo = valorDe(datos, 'correo');
    const listaId = valorDe(datos, 'listaId');
    const locales: Errores = {};
    if (!nombre) locales['nombre'] = 'Escriba el nombre o la razón social.';
    if (!numero) locales['documento'] = 'Escriba el número de documento.';
    if (documento === 'NIT' && !/^\d$/.test(dv)) locales['dv'] = 'El DV es un dígito.';
    if (!listaId) locales['listaId'] = 'Elija la lista de precios.';
    if (!correo) locales['correo'] = 'Escriba el correo.';
    setErrores(locales);
    if (Object.keys(locales).length > 0) {
      // Cada campo dice su error y el foco va al primero.
      setMensaje(null);
      enfocar(Object.keys(locales));
      return;
    }
    enviandoRef.current = true;
    setEnviando(true);
    setMensaje(null);
    try {
      const creado = await pedir<ClienteGuardado>('clientes', {
        metodo: 'POST',
        cuerpo: {
          tipo,
          tipoDoc: documento,
          documento: numero,
          dv: documento === 'NIT' ? Number(dv) : null,
          nombre,
          correo,
          listaId,
          activo: datos.get('activo') === 'on',
        },
      });
      alCrear(creado);
    } catch (fallo) {
      const porCampo = erroresPorCampo(fallo);
      setErrores(porCampo);
      // Si el campo marcado no se puede enfocar (el tipo de documento fijo), un resumen lo dice.
      const primero = Object.keys(porCampo)[0];
      const enfocable =
        primero !== undefined &&
        cuerpo.current?.querySelector(`[name="${primero}"]:not(:disabled)`) !== null;
      setMensaje(
        Object.keys(porCampo).length === 0
          ? resultadoDeError(fallo).texto
          : enfocable
            ? null
            : 'Revise los campos marcados.',
      );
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
      titulo="Nuevo cliente"
      descripcion={
        <>
          Para crear un cliente a la vez. Para muchos, use{' '}
          <Link href="/importaciones" className={ENLACE}>
            Importar desde Excel
          </Link>
          . Queda en la auditoría.
        </>
      }
      alEnviar={(evento) => void enviar(evento)}
      ocupado={enviando}
      pie={
        <>
          <Boton
            variante="secundario"
            // Mientras crea no cierra: si la API falla, el error tiene que verse.
            onClick={() => {
              if (!enviandoRef.current) alCerrar();
            }}
            aria-disabled={enviando || undefined}
          >
            Cancelar
          </Boton>
          <Boton type="submit" ocupado={enviando} textoOcupado="Creando…">
            Crear cliente
          </Boton>
        </>
      }
    >
      <div ref={cuerpo} className="contents">
        <RegionMensaje mensaje={mensaje} tono="error" />
        <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3.5">
          <Selector
            etiqueta="Tipo de cliente"
            name="tipo"
            value={tipo}
            onChange={(evento) => {
              // Como el diseño: la empresa va con NIT y la persona empieza con cédula.
              const nuevo = evento.target.value as TipoCliente;
              setTipo(nuevo);
              setTipoDoc(nuevo === 'EMPRESA' ? 'NIT' : 'CC');
              setErrores((anteriores) => {
                const resto = { ...anteriores };
                delete resto['dv'];
                delete resto['tipoDoc'];
                return resto;
              });
            }}
            opciones={[
              ['EMPRESA', TIPOS_CLIENTE.EMPRESA],
              ['PERSONA_NATURAL', TIPOS_CLIENTE.PERSONA_NATURAL],
            ]}
            error={errores['tipo'] ?? null}
          />
          {tipo === 'EMPRESA' ? (
            <Selector
              etiqueta="Tipo de documento"
              name="tipoDoc"
              value="NIT"
              disabled
              opciones={[['NIT', 'NIT']]}
              ayuda="Una empresa se identifica con NIT."
              error={errores['tipoDoc'] ?? null}
            />
          ) : (
            <Selector
              etiqueta="Tipo de documento"
              name="tipoDoc"
              value={tipoDoc}
              onChange={(evento) => setTipoDoc(evento.target.value as TipoDocumento)}
              opciones={DOCUMENTOS_PERSONA}
              error={errores['tipoDoc'] ?? null}
            />
          )}
          <div className="col-span-full">
            <Campo
              etiqueta="Nombre o razón social"
              name="nombre"
              required
              autoComplete="off"
              maxLength={200}
              error={errores['nombre'] ?? null}
            />
          </div>
          <Campo
            etiqueta="Número de documento"
            name="documento"
            required
            inputMode="numeric"
            autoComplete="off"
            spellCheck={false}
            maxLength={40}
            ayuda="Sin puntos ni DV."
            error={errores['documento'] ?? null}
          />
          {documento === 'NIT' ? (
            <Campo
              etiqueta="DV"
              name="dv"
              required
              inputMode="numeric"
              autoComplete="off"
              maxLength={1}
              ayuda="Se revisa contra el NIT al guardar."
              error={errores['dv'] ?? null}
            />
          ) : null}
          <Selector
            etiqueta="Lista de precios"
            name="listaId"
            defaultValue={listas[0]?.id}
            opciones={listas.map(
              (lista) => [lista.id, `Lista ${lista.numero} · ${lista.nombre}`] as const,
            )}
            error={errores['listaId'] ?? null}
          />
          <div className="col-span-full">
            <Campo
              etiqueta="Correo"
              name="correo"
              type="email"
              required
              autoComplete="off"
              spellCheck={false}
              maxLength={274}
              ayuda="Aquí le llegan las cotizaciones y los avisos de su contraseña."
              error={errores['correo'] ?? null}
            />
          </div>
        </div>
        <Casilla etiqueta="Activo" name="activo" defaultChecked />
      </div>
    </Dialogo>
  );
}
