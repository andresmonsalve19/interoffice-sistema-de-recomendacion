/**
 * Los asesores comerciales que atienden a los clientes (Configuración → Empresa y contacto,
 * ADR-051). La lista la edita el panel; sale en «Hablar con un asesor», en Offi, en los correos
 * y en el PDF de la cotización.
 */
import { numeroInternacional, TELEFONOS_COMERCIAL } from './contacto.js';

export interface AsesorComercial {
  /** `null`: uno de los dos teléfonos de siempre, al que nadie le ha puesto nombre. */
  nombre: string | null;
  telefono: string;
}

export const MAX_ASESORES = 20;
export const LARGO_NOMBRE_ASESOR = 60;
export const LARGO_TELEFONO_ASESOR = 30;

/** Los dos celulares de context/01, sin nombre hasta que el admin lo escriba. */
export const ASESORES_ORIGINALES: readonly AsesorComercial[] = TELEFONOS_COMERCIAL.map(
  (telefono) => ({ nombre: null, telefono }),
);

/**
 * Letras, espacios, puntos, apóstrofos y guiones. El nombre va en el prompt de Offi, en un
 * encabezado visible y en correos: sin signos que cambien lo que dicen.
 */
const NOMBRE = /^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u;
const TELEFONO = /^\+?[0-9][0-9 -]{5,28}$/;

export function esNombreAsesor(nombre: string): boolean {
  return nombre.length <= LARGO_NOMBRE_ASESOR && NOMBRE.test(nombre);
}

/** Un celular de Colombia de 10 dígitos (con o sin 57), o uno de otro país con su `+`. */
export function esTelefonoAsesor(telefono: string): boolean {
  if (telefono.length > LARGO_TELEFONO_ASESOR || !TELEFONO.test(telefono)) return false;
  const numero = numeroInternacional(telefono);
  return telefono.trim().startsWith('+') && !numero.startsWith('57')
    ? /^\d{8,15}$/.test(numero)
    : /^573\d{9}$/.test(numero);
}

/** ¿Es una lista que se puede guardar? De 1 a `MAX_ASESORES`, sin teléfonos repetidos. */
export function esListaAsesores(valor: unknown): valor is AsesorComercial[] {
  if (!Array.isArray(valor) || valor.length < 1 || valor.length > MAX_ASESORES) return false;
  const vistos = new Set<string>();
  for (const asesor of valor as unknown[]) {
    if (asesor === null || typeof asesor !== 'object') return false;
    const { nombre, telefono } = asesor as Record<string, unknown>;
    if (nombre !== null && (typeof nombre !== 'string' || !esNombreAsesor(nombre))) return false;
    if (typeof telefono !== 'string' || !esTelefonoAsesor(telefono)) return false;
    const numero = numeroInternacional(telefono);
    if (vistos.has(numero)) return false;
    vistos.add(numero);
  }
  return true;
}

/** «Hablar con Ana Pérez»; sin nombre, «Hablar con un asesor». */
export function hablarCon({ nombre }: Pick<AsesorComercial, 'nombre'>): string {
  return `Hablar con ${nombre ?? 'un asesor'}`;
}

/** «Ana Pérez: 313 529 34 49»; sin nombre, solo el número (PDF, correos y contacto de Offi). */
export function asesorConTelefono({ nombre, telefono }: AsesorComercial): string {
  return nombre === null ? telefono : `${nombre}: ${telefono}`;
}

/** Los asesores en un correo: «Ana Pérez: 313 529 34 49 o 314 594 89 23». */
export function telefonosDeAsesores(asesores: readonly AsesorComercial[]): string {
  return asesores.map(asesorConTelefono).join(' o ');
}

export type TramoContacto =
  { tipo: 'texto'; texto: string } | { tipo: 'asesor'; asesor: AsesorComercial };

const escapar = (texto: string) => texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Parte un texto de Offi donde nombra el teléfono de un asesor: la web pone ahí el enlace
 * «Hablar con …» en lugar del número. Con el número se va lo que lo rodea y ya dice el enlace: el
 * nombre («Ana: 313…», «Ana (313…)», «313… (Ana)»).
 */
export function partirPorAsesores(
  texto: string,
  asesores: readonly AsesorComercial[],
): TramoContacto[] {
  let tramos: TramoContacto[] = [{ tipo: 'texto', texto }];
  for (const asesor of asesores) {
    const digitos = numeroInternacional(asesor.telefono);
    const [indicativo, resto] = digitos.startsWith('57')
      ? ['(?:\\+?57[\\s.-]*)?', digitos.slice(2)]
      : ['\\+?', digitos];
    const numero = `${indicativo}${[...resto].join('[\\s.-]*')}`;
    const nombre = asesor.nombre === null ? null : escapar(asesor.nombre);
    const patron = new RegExp(
      nombre
        ? `(?:(?<![\\p{L}\\p{M}])${nombre}\\s*(?:[:,–-]\\s*|(?=\\()))?(?:\\((?:${numero})\\)|(?<!\\d)(?:${numero})(?!\\d)(?:\\s*\\(${nombre}\\))?)`
        : `(?<!\\d)(?:${numero})(?!\\d)`,
      'giu',
    );
    tramos = tramos.flatMap((tramo): TramoContacto[] => {
      if (tramo.tipo !== 'texto') return [tramo];
      const partes: TramoContacto[] = [];
      let desde = 0;
      for (const hallado of tramo.texto.matchAll(patron)) {
        if (hallado.index > desde) {
          partes.push({ tipo: 'texto', texto: tramo.texto.slice(desde, hallado.index) });
        }
        partes.push({ tipo: 'asesor', asesor });
        desde = hallado.index + hallado[0].length;
      }
      if (desde < tramo.texto.length) {
        partes.push({ tipo: 'texto', texto: tramo.texto.slice(desde) });
      }
      return partes;
    });
  }
  return tramos;
}
