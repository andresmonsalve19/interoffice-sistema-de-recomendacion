/**
 * Los asesores comerciales de Configuración → Empresa y contacto (ADR-051), sin React. La API
 * vuelve a revisar todo; aquí se avisa antes de pedir la contraseña.
 */
export interface Asesor {
  /** `null`: uno de los teléfonos de siempre, al que falta ponerle nombre. */
  nombre: string | null;
  telefono: string;
}

export type CampoAsesor = 'nombre' | 'telefono';
type Errores = Partial<Record<CampoAsesor, string>>;

/** El número con indicativo y solo dígitos: dos escritos distinto son el mismo. */
function numeroDe(telefono: string): string {
  const digitos = telefono.replace(/\D/g, '');
  return !telefono.trim().startsWith('+') && digitos.length === 10 ? `57${digitos}` : digitos;
}

/** Lo que falta o está mal en un asesor, por campo. */
export function problemasAsesor(
  asesor: { nombre: string; telefono: string },
  otros: readonly Asesor[],
  largoNombre: number,
): Errores {
  const errores: Errores = {};
  if (asesor.nombre === '') errores.nombre = 'Escriba el nombre del asesor.';
  else if (asesor.nombre.length > largoNombre) {
    errores.nombre = `Escriba hasta ${largoNombre} caracteres.`;
  }
  const numero = numeroDe(asesor.telefono);
  if (asesor.telefono === '') errores.telefono = 'Escriba el celular del asesor.';
  else if (
    !/^\+?\d[\d -]{5,28}$/.test(asesor.telefono) ||
    numero.length < 8 ||
    numero.length > 15 ||
    (numero.startsWith('57') && !/^573\d{9}$/.test(numero))
  ) {
    errores.telefono = 'Escriba un celular de 10 dígitos, como 300 123 45 67.';
  } else if (otros.some((otro) => numeroDe(otro.telefono) === numero)) {
    errores.telefono = 'Otro asesor ya tiene ese teléfono.';
  }
  return errores;
}

/** Los errores que devolvió la API (`asesores.<lugar>.<campo>`) del asesor que se edita. */
export function erroresAsesorDeLaApi(
  detalles: readonly { campo: string; mensaje: string }[],
  indice: number,
): Errores {
  const errores: Errores = {};
  for (const { campo, mensaje } of detalles) {
    const [, lugar, cual] = campo.split('.');
    if (lugar === String(indice) && (cual === 'nombre' || cual === 'telefono')) {
      errores[cual] ??= mensaje;
    }
  }
  return errores;
}
