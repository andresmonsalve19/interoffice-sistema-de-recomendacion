/**
 * Las vistas del asesor (ADR-037): el chat, las conversaciones guardadas y el contacto. Van en la
 * misma página, con el hash de la URL: así «atrás» del navegador vuelve a la anterior y el chat
 * sigue montado (la respuesta en curso, las tarjetas y lo escrito no se pierden).
 */
export type Vista = 'chat' | 'conversaciones' | 'contacto';

export const HASH_VISTA: Record<Vista, string> = {
  chat: '#chat',
  conversaciones: '#conversaciones',
  contacto: '#contacto',
};

/**
 * La vista de un hash. `null` si el hash no es de una vista: «Saltar al contenido» (#contenido)
 * solo mueve el foco y deja la vista como está.
 */
export function vistaDeHash(hash: string): Vista | null {
  if (hash === '' || hash === '#' || hash === HASH_VISTA.chat) return 'chat';
  if (hash === HASH_VISTA.conversaciones) return 'conversaciones';
  if (hash === HASH_VISTA.contacto) return 'contacto';
  return null;
}
