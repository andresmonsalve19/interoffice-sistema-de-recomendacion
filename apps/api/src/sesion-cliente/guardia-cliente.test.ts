import type { ExecutionContext } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { describe, expect, it } from 'vitest';
import { GALLETA_CLIENTE } from '../auth-admin/galleta.js';
import type { Entorno } from '../entorno.js';
import { GuardiaCliente } from './guardia-cliente.js';
import type { SesionClienteService, SesionValidada } from './sesion-cliente.service.js';

const WEB = 'https://web.ejemplo';
const SESION: SesionValidada = { id: 's1', priceListId: 'l1', clienteVerificadoId: 'c1' };

/** La guardia con una sesión fija (o ninguna) y la petición que recibe. */
function probar(cabeceras: Record<string, string>, metodo = 'GET', sesion = SESION) {
  const tokens: (string | null)[] = [];
  const sesiones = {
    sesionValidada: (token: string | null) => {
      tokens.push(token);
      return Promise.resolve(token ? sesion : null);
    },
  } as unknown as SesionClienteService;
  const guardia = new GuardiaCliente(sesiones, { WEB_ORIGEN: WEB } as Entorno);
  const peticion = { method: metodo, headers: cabeceras } as FastifyRequest;
  const contexto = {
    switchToHttp: () => ({ getRequest: () => peticion }),
  } as ExecutionContext;
  return { resultado: guardia.canActivate(contexto), peticion, tokens };
}

const galleta = { cookie: `${GALLETA_CLIENTE}=${'t'.repeat(43)}` };

describe('GuardiaCliente', () => {
  it('pone la sesión validada en la petición', async () => {
    const { resultado, peticion } = probar(galleta);
    await expect(resultado).resolves.toBe(true);
    expect(peticion.sesionCliente).toEqual(SESION);
  });

  it('una lectura (GET) de otro sitio es 403 aunque traiga la cookie', async () => {
    for (const sitio of ['cross-site', 'same-site']) {
      const { resultado, tokens } = probar({ ...galleta, 'sec-fetch-site': sitio });
      await expect(resultado).rejects.toMatchObject({ status: 403 });
      // Ni siquiera se consulta la sesión.
      expect(tokens).toEqual([]);
    }
  });

  it('un cambio exige el Origin exacto de la web', async () => {
    await expect(probar(galleta, 'POST').resultado).rejects.toMatchObject({ status: 403 });
    const ajeno = probar({ ...galleta, origin: 'https://otro.ejemplo' }, 'POST');
    await expect(ajeno.resultado).rejects.toMatchObject({ status: 403 });
    await expect(probar({ ...galleta, origin: WEB }, 'POST').resultado).resolves.toBe(true);
  });

  it('sin sesión válida es 401 sin_sesion', async () => {
    await expect(probar({}).resultado).rejects.toMatchObject({
      status: 401,
      codigo: 'sin_sesion',
    });
  });
});
