import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { ErrorApi, ErrorNoDisponible } from '../comun/error-api.js';
import { leerRespuestaConTope } from '../comun/leer-cuerpo.js';
import { MAX_CONTRASENA, MIN_CONTRASENA } from './contrasenas.js';

/**
 * Revisión de la contraseña nueva de un admin (ASVS 5.0 6.2.4, 6.2.11 y 6.2.12, docs/03 §41):
 * no se apoya en palabras del contexto y no aparece en filtraciones conocidas. Aplica a las que
 * escribe la persona (Mi cuenta y la activación del TOTP); la consola genera al azar 144 bits.
 */

/** La contraseña nueva en el cuerpo: entre 12 y 256 puntos de código (contrasenas.ts). */
export const esquemaContrasenaNueva = z
  .string()
  .max(MAX_CONTRASENA)
  .refine((texto) => [...texto].length >= MIN_CONTRASENA, {
    message: `Debe tener al menos ${MIN_CONTRASENA} caracteres.`,
  });

/**
 * Palabras del contexto: la empresa, la ciudad, el negocio y el panel. Se comparan sin tildes, en
 * minúscula y con las sustituciones típicas (0 por o, 1 por i, 3 por e, @ por a…).
 */
export const PALABRAS_DEL_CONTEXTO = [
  'interoffice',
  'comercializadora',
  'barranquilla',
  'colombia',
  'silla',
  'oficina',
  'asesor',
  'administrador',
  'admin',
  'panel',
  'contrasena',
  'password',
] as const;

const SUSTITUCIONES: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  $: 's',
};

/** Sin tildes, en minúscula y sin las sustituciones típicas. */
export function normalizarParaComparar(texto: string): string {
  return texto
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[013457@$]/g, (c) => SUSTITUCIONES[c] ?? c);
}

/**
 * Las palabras fijas más las de la persona: su nombre y las partes de su correo (las del dominio
 * solo desde 4 letras, para no contar `com` ni `co`).
 */
export function palabrasDelContexto(correo: string, nombre: string): string[] {
  const [local = '', dominio = ''] = correo.split('@');
  const partes = (texto: string, minimo: number) =>
    normalizarParaComparar(texto)
      .split(/[^\p{L}\p{N}]+/u)
      .filter((parte) => [...parte].length >= minimo);
  return [
    ...new Set([
      ...PALABRAS_DEL_CONTEXTO,
      ...partes(local, 3),
      ...partes(nombre, 3),
      ...partes(dominio, 4),
    ]),
  ];
}

/**
 * ¿La contraseña queda por debajo del mínimo sin las palabras del contexto? Así una frase larga
 * que menciona la empresa sirve, pero `Interoffice2026!` no: sin la palabra quedan 5 caracteres.
 * `minimo`: el del admin por defecto; el cliente tiene el suyo (ADR-036).
 */
export function quedaCortaSinContexto(
  contrasena: string,
  palabras: readonly string[],
  minimo: number = MIN_CONTRASENA,
): boolean {
  let resto = normalizarParaComparar(contrasena);
  for (const palabra of [...palabras].sort((a, b) => b.length - a.length)) {
    resto = resto.replaceAll(palabra, '');
  }
  return [...resto].length < minimo;
}

/** ¿La contraseña aparece en filtraciones conocidas? Si no se puede saber, lanza un 503. */
export interface VerificadorFiltradas {
  filtrada(contrasena: string): Promise<boolean>;
}

export const VERIFICADOR_FILTRADAS = Symbol('VERIFICADOR_FILTRADAS');

const URL_RANGO = 'https://api.pwnedpasswords.com/range/';
const TOPE_MS = 5_000;
/** Con el relleno, una respuesta trae entre 800 y 1000 líneas de 40 bytes: sobra con 256 KB. */
const MAX_RESPUESTA = 256 * 1024;

// Un estado que la persona debe conocer, no una falla de la API (error-api.ts).
const sinRevision = () =>
  new ErrorNoDisponible(
    'revision_no_disponible',
    'No se pudo revisar la contraseña en este momento. Intente de nuevo en unos minutos.',
  );

/**
 * Pwned Passwords con k-anonimato: solo salen los 5 primeros caracteres del SHA-1 de la
 * contraseña, y la respuesta trae todos los sufijos de ese rango. `Add-Padding` agrega sufijos
 * falsos (con 0 apariciones) para que el tamaño de la respuesta no delate el rango. Sin
 * redirecciones, con tiempo acotado y sin la contraseña ni el hash en los logs. Falla cerrado:
 * si el servicio no responde, la contraseña no se cambia (ASVS 6.2.4 pide revisar siempre).
 */
@Injectable()
export class PwnedPasswords implements VerificadorFiltradas {
  private readonly registro = new Logger('PwnedPasswords');

  async filtrada(contrasena: string): Promise<boolean> {
    const sha1 = createHash('sha1').update(contrasena, 'utf8').digest('hex').toUpperCase();
    const sufijo = sha1.slice(5);
    let texto: string;
    try {
      const respuesta = await fetch(URL_RANGO + sha1.slice(0, 5), {
        headers: { 'Add-Padding': 'true' },
        redirect: 'error',
        signal: AbortSignal.timeout(TOPE_MS),
      });
      if (!respuesta.ok) {
        this.registro.warn(`Pwned Passwords respondió ${respuesta.status}`);
        throw sinRevision();
      }
      // Con tope al leer, no después: una respuesta enorme no llega entera a memoria.
      texto = await leerRespuestaConTope(respuesta, MAX_RESPUESTA, () => {
        this.registro.warn('Pwned Passwords respondió más de lo esperado');
        return sinRevision();
      });
    } catch (error) {
      if (error instanceof ErrorApi) throw error;
      this.registro.warn(`Pwned Passwords no respondió: ${(error as Error).name}`);
      throw sinRevision();
    }
    return texto.split('\n').some((linea) => {
      const [candidato, veces] = linea.trim().split(':');
      return candidato === sufijo && Number(veces) > 0;
    });
  }
}
