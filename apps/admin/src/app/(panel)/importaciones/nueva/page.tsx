'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useId, useRef, useState } from 'react';
import { ENLACE, ErrorCarga } from '../../../../componentes/tabla';
import { Boton, Campo, RegionMensaje, Selector, Tarjeta } from '../../../../componentes/ui';
import { type ArchivoDescargado, esError, mensajeDe, segmento } from '../../../../lib/api';
import type { Lista } from '../../../../lib/catalogo';
import { useConsulta, useEnvio } from '../../../../lib/datos';
import { guardarArchivo } from '../../../../lib/descarga';
import { erroresPorCampo, resultadoDeError } from '../../../../lib/errores';
import { consulta } from '../../../../lib/filtros';
import {
  ESPERA_SUBIDA_MS,
  explicacionModo,
  type ModoImportacion,
  MODOS_IMPORTACION,
  nombreParaSubir,
  PLANTILLAS,
  problemaArchivo,
  TIPO_XLSX,
  TIPOS_IMPORTACION,
  type TipoImportacion,
} from '../../../../lib/importaciones';
import { useSesion } from '../../../../lib/sesion';
import { useTitulo } from '../../../../lib/titulo';

type CampoFormulario = 'tipo' | 'listaId' | 'modo' | 'archivo';
const ORDEN: readonly CampoFormulario[] = ['tipo', 'listaId', 'modo', 'archivo'];
/** Errores de la API sobre el archivo mismo, sin `detalles`: van al campo «Archivo». */
const ERRORES_DEL_ARCHIVO = [
  'archivo_invalido',
  'demasiado_grande',
  'tipo_no_admitido',
  'tiempo_agotado',
] as const;

export default function NuevaImportacion() {
  const router = useRouter();
  const { pedir } = useSesion();
  const listas = useConsulta<{ filas: Lista[] }>('listas');
  const [tipo, setTipo] = useState<TipoImportacion | ''>('');
  const [listaId, setListaId] = useState('');
  const [modo, setModo] = useState<ModoImportacion>('UPSERT');
  const [archivo, setArchivo] = useState<File | null>(null);
  const [errores, setErrores] = useState<Partial<Record<CampoFormulario, string>>>({});
  const [mensaje, setMensaje] = useState<{ texto: string; tono: 'error' | 'info' } | null>(null);
  const subida = useEnvio();
  const descarga = useEnvio();
  const [descargada, setDescargada] = useState<string | null>(null);
  const formulario = useRef<HTMLFormElement>(null);
  const idModo = useId();
  useTitulo('Nueva importación', 'Importaciones');

  // El stock solo se importa en modo agregar (la API rechaza el reemplazo).
  const modoEfectivo: ModoImportacion = tipo === 'STOCK' ? 'UPSERT' : modo;

  /** Lleva el foco al primer campo con error (en el orden del formulario). */
  function enfocar(conError: Partial<Record<CampoFormulario, string>>) {
    const primero = ORDEN.find((campo) => conError[campo]);
    if (!primero) return;
    const elemento = formulario.current?.elements.namedItem(primero);
    if (elemento instanceof RadioNodeList) {
      (elemento[0] as HTMLElement | undefined)?.focus();
    } else if (elemento instanceof HTMLElement) {
      elemento.focus();
    }
  }

  function validar(): Partial<Record<CampoFormulario, string>> {
    const encontrados: Partial<Record<CampoFormulario, string>> = {};
    if (tipo === '') encontrados.tipo = 'Elija qué va a importar.';
    if (tipo === 'LISTA' && listaId === '') encontrados.listaId = 'Elija la lista.';
    const problema = problemaArchivo(archivo);
    if (problema) encontrados.archivo = problema;
    return encontrados;
  }

  async function alEnviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const locales = validar();
    setErrores(locales);
    if (Object.keys(locales).length > 0 || tipo === '' || archivo === null) {
      setMensaje({ texto: 'Revise los campos marcados.', tono: 'error' });
      enfocar(locales);
      return;
    }
    setMensaje(null);
    await subida.ejecutar(async () => {
      try {
        const creada = await pedir<{ id: string }>(
          `importaciones${consulta({
            tipo,
            modo: modoEfectivo,
            listaId: tipo === 'LISTA' ? listaId : null,
            nombre: nombreParaSubir(archivo.name),
          })}`,
          {
            metodo: 'POST',
            archivo: { datos: archivo, tipo: TIPO_XLSX },
            esperaMs: ESPERA_SUBIDA_MS,
          },
        );
        router.push(`/importaciones/${segmento(creada.id)}`);
      } catch (error) {
        const porCampo = erroresPorCampo(error);
        const delServidor: Partial<Record<CampoFormulario, string>> = {};
        for (const campo of ORDEN) {
          const texto = porCampo[campo] ?? (campo === 'archivo' ? porCampo.nombre : undefined);
          if (texto) delServidor[campo] = texto;
        }
        if (ERRORES_DEL_ARCHIVO.some((codigo) => esError(error, codigo))) {
          delServidor.archivo = mensajeDe(error);
        }
        setErrores(delServidor);
        setMensaje(resultadoDeError(error));
        enfocar(delServidor);
      }
    });
  }

  async function descargarPlantilla() {
    if (tipo === '') return;
    const plantilla = PLANTILLAS[tipo];
    setMensaje(null);
    setDescargada(null);
    await descarga.ejecutar(async () => {
      try {
        const recibido = await pedir<ArchivoDescargado>(
          `importaciones/plantillas/${segmento(plantilla)}`,
          { formato: 'archivo' },
        );
        const nombre = recibido.nombre ?? `plantilla-${plantilla}.xlsx`;
        guardarArchivo(recibido, nombre);
        setDescargada(`Se descargó ${nombre}.`);
      } catch (error) {
        setMensaje(resultadoDeError(error));
      }
    });
  }

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div>
        <Link href="/importaciones" className={`text-sm ${ENLACE}`}>
          Volver a importaciones
        </Link>
        <h1 className="mt-4 text-2xl font-semibold text-neutral-900">Nueva importación</h1>
        <p className="mt-1 text-neutral-700">
          Suba el archivo y revise la vista previa: muestra los errores por fila y lo que cambiaría.
          Nada cambia hasta que usted la aplique.
        </p>
      </div>

      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />

      <Tarjeta>
        <form
          ref={formulario}
          noValidate
          onSubmit={(evento) => void alEnviar(evento)}
          className="flex flex-col gap-5"
        >
          <Selector
            etiqueta="Qué va a importar"
            name="tipo"
            vacia="Elija…"
            value={tipo}
            error={errores.tipo ?? null}
            onChange={(evento) => {
              setTipo(evento.target.value as TipoImportacion | '');
              setDescargada(null);
            }}
            opciones={Object.entries(TIPOS_IMPORTACION)}
          />

          {tipo === 'LISTA' ? (
            <Selector
              etiqueta="Lista"
              name="listaId"
              vacia={listas.datos ? 'Elija…' : 'Cargando listas…'}
              value={listaId}
              error={errores.listaId ?? null}
              onChange={(evento) => setListaId(evento.target.value)}
              opciones={(listas.datos?.filas ?? []).map(
                (lista) => [lista.id, `Lista ${lista.numero}: ${lista.nombre}`] as const,
              )}
            />
          ) : null}
          {tipo === 'LISTA' && listas.error ? (
            <ErrorCarga mensaje={listas.error} alReintentar={listas.recargar} />
          ) : null}

          {tipo === '' ? null : tipo === 'STOCK' ? (
            <p className="text-sm text-neutral-700">
              El stock se importa siempre en modo «{MODOS_IMPORTACION.UPSERT.toLowerCase()}»:{' '}
              {explicacionModo('STOCK', 'UPSERT').toLowerCase()}
            </p>
          ) : (
            <fieldset
              aria-describedby={`${idModo}-ayuda${errores.modo ? ` ${idModo}-error` : ''}`}
              className="flex flex-col gap-2"
            >
              <legend className="text-sm font-medium text-neutral-900">Modo</legend>
              {(Object.keys(MODOS_IMPORTACION) as ModoImportacion[]).map((valor) => (
                <div key={valor} className="flex min-h-11 items-start gap-3">
                  <input
                    id={`${idModo}-${valor}`}
                    type="radio"
                    name="modo"
                    value={valor}
                    checked={modo === valor}
                    onChange={() => setModo(valor)}
                    aria-describedby={`${idModo}-${valor}-detalle`}
                    aria-invalid={errores.modo ? true : undefined}
                    className="mt-1 size-5 accent-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700"
                  />
                  <div>
                    <label htmlFor={`${idModo}-${valor}`} className="text-base text-neutral-900">
                      {MODOS_IMPORTACION[valor]}
                    </label>
                    <p id={`${idModo}-${valor}-detalle`} className="text-sm text-neutral-700">
                      {explicacionModo(tipo, valor)}
                    </p>
                  </div>
                </div>
              ))}
              <p id={`${idModo}-ayuda`} className="text-sm text-neutral-700">
                Lo que se quitaría aparece en la vista previa antes de aplicar.
              </p>
              {errores.modo ? (
                <p id={`${idModo}-error`} className="text-sm font-medium text-red-800">
                  {errores.modo}
                </p>
              ) : null}
            </fieldset>
          )}

          {tipo === '' ? null : (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-neutral-700">
                {`¿No tiene el formato? Descargue la plantilla de ${TIPOS_IMPORTACION[tipo].toLowerCase()}, llénela y súbala.`}
              </p>
              <div>
                <Boton
                  variante="secundario"
                  ocupado={descarga.ocupado}
                  textoOcupado="Descargando…"
                  onClick={() => void descargarPlantilla()}
                >
                  Descargar la plantilla
                </Boton>
              </div>
              <p role="status" className="text-sm text-neutral-700">
                {descargada}
              </p>
            </div>
          )}

          <Campo
            etiqueta="Archivo de Excel"
            name="archivo"
            type="file"
            accept={`.xlsx,${TIPO_XLSX}`}
            ayuda="Formato .xlsx, hasta 10 MB."
            error={errores.archivo ?? null}
            onChange={(evento) => {
              setArchivo(evento.target.files?.[0] ?? null);
              setErrores(({ archivo: _anterior, ...resto }) => resto);
            }}
          />

          <div className="flex flex-col gap-2">
            <div>
              <Boton type="submit" ocupado={subida.ocupado} textoOcupado="Subiendo…">
                Subir y revisar
              </Boton>
            </div>
            <p role="status" className="text-sm text-neutral-700">
              {subida.ocupado ? 'Subiendo el archivo; puede tardar hasta un minuto.' : ''}
            </p>
          </div>
        </form>
      </Tarjeta>
    </div>
  );
}
