import { randomBytes, randomInt } from 'node:crypto';
import {
  MODELO_EMBEDDINGS,
  NOMBRE_MODELO_EMBEDDINGS,
  type ResultadoCarrito,
} from '@interoffice/ai';
import { guardarEmbedding } from '@interoffice/db';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { ClavesService } from '../../ia/claves.service.js';
import { SIN_CONVERSACION } from '../../ia/gateway.service.js';
import {
  clientePruebas,
  conApp,
  conBd,
  type ContextoE2e,
  TOPE_E2E,
} from '../../pruebas/app-bd.prueba.js';
import type { SesionValidada } from '../../sesion-cliente/sesion-cliente.service.js';
import { CarritoService, LIMITES_CARRITO } from './carrito.service.js';
import {
  AVISO_MISMO_CODIGO,
  AVISO_SIN_ATRIBUTOS,
  CatalogoAsesorService,
} from './catalogo-asesor.service.js';
import { HerramientasAsesorService } from './herramientas-asesor.service.js';

type Bd = ContextoE2e['bd'];
type Estado = 'DISPONIBLE' | 'AGOTADO' | 'PROXIMAMENTE' | 'NO_APLICA';

/** Un vector que apunta a un solo eje: el más cercano a sí mismo y lejos de los reales. */
const vectorEje = (eje: number) =>
  Array.from({ length: MODELO_EMBEDDINGS.dimensiones }, (_, i) => (i === eje ? 1 : 0));

/** Lo que el generador simulado recibió (para ver que solo llega el texto de la búsqueda). */
const consultas: string[] = [];
let generadorFalla = false;
const opcionesIa = {
  fabricaEmbeddings: () => ({
    modelo: NOMBRE_MODELO_EMBEDDINGS,
    dimensiones: MODELO_EMBEDDINGS.dimensiones,
    generar: (textos: readonly string[]) => {
      consultas.push(...textos);
      if (generadorFalla) return Promise.reject(new Error('OpenAI caído: texto del cliente'));
      return Promise.resolve(textos.map(() => vectorEje(7)));
    },
  }),
};

/**
 * Herramientas del asesor contra la BD (tarea 5.2, ADR-017). Criterio de docs/01: ninguna
 * herramienta acepta la lista; sale de la sesión.
 */
describe.skipIf(!conBd)('Herramientas del asesor', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  const prueba = (cuerpo: (c: ContextoE2e) => Promise<void>) =>
    conApp(prisma, cuerpo, { ia: opcionesIa });

  const unico = () => `ZQ${randomInt(0, 1e9)}`;
  /** Una palabra inventada, sin números (para buscarla por palabras). */
  // Termina en «o»: con la «s» queda «-os», que el lematizador del español quita igual que la
  // «o» sola. Con una letra final al azar, el plural a veces no llegaba a la misma raíz y la
  // prueba fallaba de vez en cuando.
  const palabraUnica = () =>
    `zafir${Array.from({ length: 6 }, () => String.fromCharCode(97 + randomInt(0, 26))).join('')}o`;

  async function categoria(bd: Bd) {
    const slug = `asesor-${unico().toLowerCase()}`;
    return bd.category.create({
      data: { slug, nombre: 'Sillas de prueba del asesor', orden: 998 },
      select: { id: true, slug: true },
    });
  }

  async function producto(
    bd: Bd,
    categoryId: string,
    datos: {
      codigo?: string | null;
      referencia?: string;
      nombre?: string;
      familia?: string | null;
      tipo?: 'SILLA' | 'PARTE';
      estado?: Estado;
      stock?: number | null;
      disponibleDesde?: Date | null;
      activo?: boolean;
      atributos?: object;
    } = {},
  ) {
    const estado = datos.estado ?? 'DISPONIBLE';
    const stockPorDefecto = estado === 'DISPONIBLE' ? 10 : estado === 'NO_APLICA' ? null : 0;
    return bd.product.create({
      data: {
        codigo: datos.codigo ?? null,
        referencia: datos.referencia ?? unico(),
        nombre: datos.nombre ?? 'Producto del asesor',
        familia: datos.familia ?? null,
        tipo: datos.tipo ?? 'SILLA',
        categoryId,
        descripcion: 'Descripción de prueba',
        estado,
        stock: datos.stock === undefined ? stockPorDefecto : datos.stock,
        disponibleDesde: datos.disponibleDesde ?? null,
        activo: datos.activo ?? true,
        atributos: datos.atributos ?? {},
        esPrueba: true,
      },
      select: { id: true, referencia: true },
    });
  }

  async function listas(bd: Bd) {
    const [l1, l2] = await Promise.all([
      bd.priceList.findFirstOrThrow({ where: { esDefault: true }, select: { id: true } }),
      bd.priceList.findFirstOrThrow({ where: { requiereOtp: true }, select: { id: true } }),
    ]);
    return { l1: l1.id, l2: l2.id };
  }

  /** La sesión de un cliente que entró con su contraseña, en su lista (ADR-011, ADR-036). */
  async function sesionEn(bd: Bd, priceListId: string): Promise<SesionValidada> {
    const cliente = await bd.client.create({
      data: {
        tipo: 'PERSONA_NATURAL',
        tipoDoc: 'CC',
        documento: `7${String(randomInt(0, 1e9)).padStart(9, '0')}`,
        nombre: 'Cliente de prueba',
        email: 'cliente.prueba@ejemplo.co',
        priceListId,
        origen: 'ADMIN',
        esPrueba: true,
      },
      select: { id: true },
    });
    const fila = await bd.clientSession.create({
      data: {
        priceListId,
        clientId: cliente.id,
        otpVerificadoAt: new Date(),
        tokenHash: randomBytes(32).toString('hex'),
        expiresAt: new Date(Date.now() + 60 * 60_000),
        ipHash: 'ip-de-prueba',
      },
      select: { id: true, priceListId: true },
    });
    return { ...fila, clienteVerificadoId: cliente.id };
  }

  const servicios = (c: ContextoE2e) => ({
    catalogo: c.app.get(CatalogoAsesorService),
    carrito: c.app.get(CarritoService),
    herramientas: c.app.get(HerramientasAsesorService),
  });

  const conClave = (c: ContextoE2e, clave: string | null = 'clave-de-prueba') =>
    vi.spyOn(c.app.get(ClavesService), 'claveActiva').mockResolvedValue(clave);

  describe('buscar_productos', () => {
    it('el código o la referencia exactos van primero, sin importar signos ni mayúsculas', () =>
      prueba(async (c) => {
        conClave(c, null);
        const cat = await categoria(c.bd);
        const ref = `${unico()}-MS`;
        const buscado = await producto(c.bd, cat.id, { referencia: ref });
        await producto(c.bd, cat.id, { nombre: `Otra silla ${ref}` });
        const { productos, semantica } = await servicios(c).catalogo.buscar(
          {
            texto: ref.toLowerCase().replace('-', ' '),
          },
          SIN_CONVERSACION,
        );
        expect(semantica).toBe(false);
        expect(productos[0]?.id).toBe(buscado.id);
      }));

    it('un código que tienen varios productos trae el aviso para preguntar cuál', () =>
      prueba(async (c) => {
        conClave(c, null);
        const cat = await categoria(c.bd);
        const codigo = `600-${String(randomInt(0, 1e9)).padStart(9, '0')}`;
        const a = await producto(c.bd, cat.id, { codigo });
        const b = await producto(c.bd, cat.id, { codigo });
        const { catalogo } = servicios(c);
        const { productos, mismoCodigo, exacto } = await catalogo.buscar(
          { texto: codigo },
          SIN_CONVERSACION,
        );
        expect(exacto).toBeUndefined();
        expect(new Set(mismoCodigo?.ids)).toEqual(new Set([a.id, b.id]));
        expect(mismoCodigo?.aviso).toBe(AVISO_MISMO_CODIGO);
        expect(productos.slice(0, 2).map((p) => p.id)).toEqual(
          expect.arrayContaining([a.id, b.id]),
        );
        expect(await catalogo.buscar({ texto: a.referencia }, SIN_CONVERSACION)).not.toHaveProperty(
          'mismoCodigo',
        );

        // Si un paquete los trae a los dos, son las piezas de un juego: no se pregunta cuál.
        await c.bd.productBundle.create({
          data: {
            clave: `PAQ:${unico()}`,
            nombre: 'Par',
            items: { create: [{ productId: a.id }, { productId: b.id, orden: 1 }] },
          },
        });
        expect(await catalogo.buscar({ texto: codigo }, SIN_CONVERSACION)).not.toHaveProperty(
          'mismoCodigo',
        );
      }));

    it('un código exacto aparece aunque el tipo, la categoría o soloDisponibles no le sirvan', () =>
      prueba(async (c) => {
        conClave(c, null);
        const cat = await categoria(c.bd);
        const otra = await categoria(c.bd);
        const codigo = `800-${unico()}`;
        const brazo = await producto(c.bd, cat.id, {
          codigo,
          tipo: 'PARTE',
          estado: 'AGOTADO',
        });
        const { productos } = await servicios(c).catalogo.buscar(
          {
            texto: codigo,
            tipo: 'ADICIONAL',
            categoria: otra.slug,
            soloDisponibles: true,
          },
          SIN_CONVERSACION,
        );
        expect(productos[0]?.id).toBe(brazo.id);
        const { exacto } = await servicios(c).catalogo.buscar({ texto: codigo }, SIN_CONVERSACION);
        expect(exacto).toEqual({ id: brazo.id, referencia: brazo.referencia });
        const otraBusqueda = await servicios(c).catalogo.buscar(
          { texto: 'silla', limite: 1 },
          SIN_CONVERSACION,
        );
        expect(otraBusqueda).not.toHaveProperty('exacto');
      }));

    it('sin productos con todos los atributos, busca sin ellos y lo avisa', () =>
      prueba(async (c) => {
        conClave(c, null);
        const cat = await categoria(c.bd);
        const palabra = palabraUnica();
        const silla = await producto(c.bd, cat.id, {
          nombre: `Silla ${palabra}`,
          atributos: { caracteristicas: ['Piel integral'] },
        });
        const { catalogo } = servicios(c);
        const con = await catalogo.buscar(
          { texto: palabra, atributos: ['piel integral'] },
          SIN_CONVERSACION,
        );
        expect(con).not.toHaveProperty('sinAtributos');
        const sin = await catalogo.buscar(
          { texto: palabra, atributos: ['fácil limpieza'] },
          SIN_CONVERSACION,
        );
        expect(sin.sinAtributos).toBe(AVISO_SIN_ATRIBUTOS);
        expect(sin.productos.map((p) => p.id)).toContain(silla.id);
      }));

    it('las palabras que no están en el catálogo no impiden hallar por las demás', () =>
      prueba(async (c) => {
        conClave(c, null);
        const cat = await categoria(c.bd);
        const [uno, dos] = [palabraUnica(), palabraUnica()];
        const silla = await producto(c.bd, cat.id, { nombre: `Silla ${uno} ${dos}` });
        const { productos } = await servicios(c).catalogo.buscar(
          {
            texto: `${uno} ${dos} ${palabraUnica()} ${palabraUnica()} ${palabraUnica()}`,
            categoria: cat.slug,
          },
          SIN_CONVERSACION,
        );
        expect(productos.map((p) => p.id)).toEqual([silla.id]);
      }));

    it('identificar da la referencia y el código solo de los productos activos', () =>
      prueba(async (c) => {
        const cat = await categoria(c.bd);
        const codigo = `700-${unico()}`;
        const activo = await producto(c.bd, cat.id, { codigo });
        const inactivo = await producto(c.bd, cat.id, { activo: false });
        const filas = await servicios(c).catalogo.identificar([activo.id, activo.id, inactivo.id]);
        expect(filas).toEqual([{ id: activo.id, referencia: activo.referencia, codigo }]);
        const porReferencia = await servicios(c).catalogo.porReferencia([
          ` ${activo.referencia.toLowerCase()} `,
          inactivo.referencia,
        ]);
        expect(porReferencia).toEqual([{ id: activo.id, referencia: activo.referencia, codigo }]);
      }));

    it('cada resultado trae los paquetes vigentes que lo incluyen', () =>
      prueba(async (c) => {
        conClave(c, null);
        const cat = await categoria(c.bd);
        const familia = unico();
        const der = await producto(c.bd, cat.id, { referencia: `${familia} DER`, tipo: 'PARTE' });
        const izq = await producto(c.bd, cat.id, { referencia: `${familia} IZQ`, tipo: 'PARTE' });
        const suelto = await producto(c.bd, cat.id, { referencia: `${familia} X`, tipo: 'PARTE' });
        const inactivo = await producto(c.bd, cat.id, { activo: false });
        const par = await c.bd.productBundle.create({
          data: {
            clave: `PAQ:${unico()}`,
            nombre: `${familia} DER + ${familia} IZQ`,
            items: { create: [{ productId: der.id }, { productId: izq.id, orden: 1 }] },
          },
          select: { id: true, nombre: true },
        });
        // Un paquete con un producto inactivo no está vigente: no se ofrece.
        await c.bd.productBundle.create({
          data: {
            clave: `PAQ:${unico()}`,
            nombre: 'Paquete no vigente',
            items: { create: [{ productId: der.id }, { productId: inactivo.id, orden: 1 }] },
          },
        });
        const { productos } = await servicios(c).catalogo.buscar(
          {
            categoria: cat.slug,
            limite: 10,
          },
          SIN_CONVERSACION,
        );
        const porId = new Map(productos.map((p) => [p.id, p]));
        expect(porId.get(der.id)?.paquetes).toEqual([par]);
        expect(porId.get(izq.id)?.paquetes).toEqual([par]);
        expect(porId.get(suelto.id)).not.toHaveProperty('paquetes');
      }));

    it('por palabras sin tildes y en plural, con los filtros', () =>
      prueba(async (c) => {
        conClave(c, null);
        const cat = await categoria(c.bd);
        const palabra = palabraUnica();
        const atributos = { caracteristicas: ['Brazos fijos en polipropileno', 'Malla'] };
        const disponible = await producto(c.bd, cat.id, {
          nombre: `Silla ${palabra} ergonómica`,
          atributos,
        });
        const agotada = await producto(c.bd, cat.id, {
          nombre: `Silla ${palabra}`,
          estado: 'AGOTADO',
          atributos,
        });
        const sinBrazos = await producto(c.bd, cat.id, { nombre: `Silla ${palabra}` });
        const parte = await producto(c.bd, cat.id, {
          nombre: `Brazo ${palabra}`,
          tipo: 'PARTE',
          atributos,
        });
        const inactiva = await producto(c.bd, cat.id, {
          nombre: `Silla ${palabra}`,
          activo: false,
          atributos,
        });
        const { catalogo } = servicios(c);
        const ids = async (entrada: Parameters<typeof catalogo.buscar>[0]) =>
          (await catalogo.buscar({ limite: 15, ...entrada }, SIN_CONVERSACION)).productos.map(
            (p) => p.id,
          );

        const todas = await ids({ texto: `sillas ${palabra}s ERGONÓMICAS` });
        expect(todas[0]).toBe(disponible.id);
        expect(todas).not.toContain(inactiva.id);
        // Solo la palabra en plural: «sillas» empata con todas las sillas del catálogo y el tope de
        // 15 podía dejar por fuera a la agotada o a la sin brazos.
        const conPalabra = await ids({ texto: `${palabra}s` });
        expect(conPalabra).toEqual(
          expect.arrayContaining([disponible.id, agotada.id, sinBrazos.id]),
        );
        expect(conPalabra).not.toContain(inactiva.id);

        expect(await ids({ texto: palabra, soloDisponibles: true })).not.toContain(agotada.id);
        expect(await ids({ texto: palabra, tipo: 'PARTE' })).toEqual([parte.id]);
        expect(
          new Set(await ids({ texto: palabra, categoria: cat.slug, atributos: ['brazo fijo'] })),
        ).toEqual(new Set([disponible.id, agotada.id, parte.id]));
        // Sin texto: solo filtros, en el orden del catálogo.
        expect(new Set(await ids({ categoria: cat.slug }))).toEqual(
          new Set([disponible.id, agotada.id, sinBrazos.id, parte.id]),
        );
      }));

    it('por significado con la clave del panel; sin ella o si falla, solo por palabras', () =>
      prueba(async (c) => {
        const cat = await categoria(c.bd);
        const cercano = await producto(c.bd, cat.id, { nombre: 'Taburete alto' });
        await guardarEmbedding(c.bd, {
          productId: cercano.id,
          modelo: NOMBRE_MODELO_EMBEDDINGS,
          hash: 'a'.repeat(64),
          vector: vectorEje(7),
        });
        const { catalogo } = servicios(c);
        const texto = 'algo para sentarme en la barra de la cocina';

        const clave = conClave(c);
        consultas.length = 0;
        const conSemantica = await catalogo.buscar(
          { texto, categoria: cat.slug },
          SIN_CONVERSACION,
        );
        expect(conSemantica).toMatchObject({ semantica: true });
        expect(conSemantica.productos.map((p) => p.id)).toEqual([cercano.id]);
        expect(consultas).toEqual([texto]);

        generadorFalla = true;
        try {
          const caida = await catalogo.buscar({ texto, categoria: cat.slug }, SIN_CONVERSACION);
          expect(caida).toEqual({ productos: [], semantica: false });
        } finally {
          generadorFalla = false;
        }

        // Al proveedor no van correos ni teléfonos; si solo había eso, no se le envía nada.
        consultas.length = 0;
        await catalogo.buscar(
          {
            texto: `${texto}, soy ana@correo.com y mi celular es +57 300 123 4567`,
            categoria: cat.slug,
          },
          SIN_CONVERSACION,
        );
        expect(consultas).toEqual([`${texto}, soy y mi celular es`]);
        consultas.length = 0;
        expect(
          await catalogo.buscar({ texto: '300 123 4567', categoria: cat.slug }, SIN_CONVERSACION),
        ).toMatchObject({ semantica: false });
        expect(consultas).toEqual([]);

        // Con el código exacto no hace falta el significado.
        expect(
          await catalogo.buscar(
            { texto: cercano.referencia, categoria: cat.slug },
            SIN_CONVERSACION,
          ),
        ).toMatchObject({ semantica: false, productos: [{ id: cercano.id }] });
        expect(consultas).toEqual([]);

        clave.mockResolvedValue(null);
        expect(
          await catalogo.buscar({ texto: 'taburete', categoria: cat.slug }, SIN_CONVERSACION),
        ).toMatchObject({
          semantica: false,
          productos: [{ id: cercano.id }],
        });
      }));

    it('guarda lo que buscaron y no tiene ningún producto con todas las palabras (ADR-043)', () =>
      prueba(async (c) => {
        const cat = await categoria(c.bd);
        await producto(c.bd, cat.id, { nombre: 'Silla ergonómica gerente' });
        const conversacion = await c.bd.conversation.create({
          data: { priceListNumero: 1 },
          select: { id: true },
        });
        const contexto = { agente: 'ASESOR' as const, conversacionId: conversacion.id };
        const { catalogo } = servicios(c);
        await catalogo.buscar({ texto: 'silla ergonómica', categoria: cat.slug }, contexto);
        await catalogo.buscar(
          { texto: 'silla gamer, escriba a ana@correo.co o al 300 123 4567', categoria: cat.slug },
          contexto,
        );
        // Fuera de una conversación (pruebas, el set dorado sin guardar) no se guarda.
        await catalogo.buscar({ texto: 'escritorio en L', categoria: cat.slug }, SIN_CONVERSACION);
        const guardadas = await c.bd.searchMiss.findMany({
          where: { conversationId: conversacion.id },
          select: { texto: true },
        });
        expect(guardadas).toHaveLength(1);
        expect(guardadas[0]?.texto).toContain('silla gamer');
        expect(guardadas[0]?.texto).not.toMatch(/ana@correo|300 123 4567/);
      }));

    it('la búsqueda por significado solo mira los candidatos de los filtros', () =>
      prueba(async (c) => {
        conClave(c);
        const [cat, otraCat] = await Promise.all([categoria(c.bd), categoria(c.bd)]);
        const afuera = await producto(c.bd, otraCat.id, { nombre: 'Taburete de otra categoría' });
        await guardarEmbedding(c.bd, {
          productId: afuera.id,
          modelo: NOMBRE_MODELO_EMBEDDINGS,
          hash: 'b'.repeat(64),
          vector: vectorEje(7),
        });
        await producto(c.bd, cat.id);
        expect(
          await servicios(c).catalogo.buscar(
            { texto: 'algo para la barra', categoria: cat.slug },
            SIN_CONVERSACION,
          ),
        ).toEqual({ productos: [], semantica: true });
      }));

    it('un código dentro de la frase cuenta; una palabra que lo contiene, no', () =>
      prueba(async (c) => {
        conClave(c, null);
        const cat = await categoria(c.bd);
        const palabra = palabraUnica();
        const codigo = await producto(c.bd, cat.id, {
          referencia: `${palabra.slice(0, 5).toUpperCase()}-T`,
          nombre: 'Brazo con código',
        });
        const nombrada = await producto(c.bd, cat.id, {
          nombre: `Silla ${palabra.slice(0, 5)}tura`,
        });
        const { catalogo } = servicios(c);
        const ids = async (texto: string) =>
          (await catalogo.buscar({ texto, categoria: cat.slug }, SIN_CONVERSACION)).productos.map(
            (p) => p.id,
          );
        // "zafir-t" va dentro de la consulta, separado: es el código.
        expect((await ids(`quiero el ${palabra.slice(0, 5)} t para mi silla`))[0]).toBe(codigo.id);
        // La palabra entera empieza por las letras del código, pero no es el código.
        expect(await ids(`${palabra.slice(0, 5)}tura`)).toEqual([nombrada.id]);
      }));

    it('"" es sin filtro; una categoría que no existe trae las válidas', () =>
      prueba(async (c) => {
        conClave(c, null);
        const cat = await categoria(c.bd);
        const p = await producto(c.bd, cat.id);
        const { catalogo } = servicios(c);
        expect(
          await catalogo.buscar({ texto: '', categoria: cat.slug, limite: 5 }, SIN_CONVERSACION),
        ).toMatchObject({
          productos: [{ id: p.id }],
        });
        expect(
          (await catalogo.buscar({ texto: p.referencia, categoria: '' }, SIN_CONVERSACION))
            .productos[0]?.id,
        ).toBe(p.id);
        const error = await catalogo
          .buscar({ texto: 'silla', categoria: 'no-existe' }, SIN_CONVERSACION)
          .catch((e: unknown) => e);
        expect(error).toMatchObject({ codigo: 'NO_ENCONTRADO' });
        expect((error as Error).message).toContain(cat.slug);
      }));

    it('el texto del catálogo llega sin caracteres invisibles', () =>
      prueba(async (c) => {
        conClave(c, null);
        const cat = await categoria(c.bd);
        const p = await producto(c.bd, cat.id, {
          nombre: 'Silla\u200b oculta\u202e',
          atributos: { caracteristicas: ['Malla\u2066 negra'] },
        });
        const { productos } = await servicios(c).catalogo.buscar(
          { texto: p.referencia },
          SIN_CONVERSACION,
        );
        expect(productos[0]).toMatchObject({
          nombre: 'Silla oculta',
          caracteristicas: ['Malla negra'],
        });
      }));

    it('no expone precio, stock ni datos internos', () =>
      prueba(async (c) => {
        conClave(c, null);
        const cat = await categoria(c.bd);
        const p = await producto(c.bd, cat.id, {
          atributos: { catalogo: { pagina: '3' }, caracteristicas: ['Base nylon'] },
        });
        const { productos } = await servicios(c).catalogo.buscar(
          { texto: p.referencia },
          SIN_CONVERSACION,
        );
        expect(Object.keys(productos[0] ?? {}).sort()).toEqual(
          [
            'caracteristicas',
            'categoria',
            'codigo',
            'estado',
            'familia',
            'id',
            'imagen',
            'nombre',
            'referencia',
            'tipo',
          ].sort(),
        );
        expect(JSON.stringify(productos)).not.toMatch(/stock|precio|pagina/i);
      }));
  });

  describe('obtener_producto y disponibilidad', () => {
    it('ficha con atributos curados, variantes y paquetes; la fecha solo si está por llegar', () =>
      prueba(async (c) => {
        const cat = await categoria(c.bd);
        const familia = unico();
        const futura = new Date(Date.now() + 20 * 24 * 60 * 60_000);
        const silla = await producto(c.bd, cat.id, {
          familia,
          estado: 'PROXIMAMENTE',
          disponibleDesde: futura,
          atributos: {
            catalogo: { pagina: '9' },
            caracteristicas: ['Espaldar en malla'],
            mecanismo: 'MS',
            brazo: 'BR-T',
            mecanismosDelModelo: ['MS', 'MB2'],
          },
        });
        const variante = await producto(c.bd, cat.id, { familia });
        await producto(c.bd, cat.id, { familia, activo: false });
        const otra = await producto(c.bd, cat.id);
        const paquete = await c.bd.productBundle.create({
          data: {
            clave: `PAQ:${unico()}`,
            nombre: 'Paquete de prueba',
            items: { create: [{ productId: silla.id }, { productId: otra.id, orden: 1 }] },
          },
          select: { id: true },
        });
        const { catalogo } = servicios(c);
        const ficha = await catalogo.ficha(silla.id);
        expect(ficha).toMatchObject({
          id: silla.id,
          estado: 'PROXIMAMENTE',
          disponibleDesde: futura.toISOString().slice(0, 10),
          caracteristicas: ['Espaldar en malla'],
          mecanismo: 'MS',
          brazo: 'BR-T',
          variantes: [{ id: variante.id }],
          paquetes: [{ id: paquete.id, items: [{ id: silla.id }, { id: otra.id }] }],
        });
        expect(JSON.stringify(ficha)).not.toMatch(/pagina|mecanismosDelModelo|stock/);

        await c.bd.product.update({
          where: { id: silla.id },
          data: { disponibleDesde: new Date('2020-01-01') },
        });
        expect((await catalogo.ficha(silla.id))?.disponibleDesde).toBeNull();
        await c.bd.product.update({ where: { id: otra.id }, data: { activo: false } });
        expect((await catalogo.ficha(silla.id))?.paquetes).toEqual([]);
        expect(await catalogo.ficha(otra.id)).toBeNull();
      }));

    it('disponibilidad de productos y paquetes, sin cantidades', () =>
      prueba(async (c) => {
        const cat = await categoria(c.bd);
        const [disponible, agotado, accesorio, inactivo] = await Promise.all([
          producto(c.bd, cat.id),
          producto(c.bd, cat.id, { estado: 'AGOTADO' }),
          producto(c.bd, cat.id, { estado: 'NO_APLICA' }),
          producto(c.bd, cat.id, { activo: false }),
        ]);
        const paquete = await c.bd.productBundle.create({
          data: {
            clave: `PAQ:${unico()}`,
            nombre: 'Paquete',
            items: { create: [{ productId: disponible.id }, { productId: agotado.id }] },
          },
          select: { id: true },
        });
        const estados = await servicios(c).catalogo.disponibilidad([
          agotado.id,
          disponible.id,
          paquete.id,
          accesorio.id,
          inactivo.id,
          disponible.id,
        ]);
        expect(estados).toEqual([
          { id: agotado.id, tipo: 'producto', estado: 'AGOTADO', disponibleDesde: null },
          { id: disponible.id, tipo: 'producto', estado: 'DISPONIBLE', disponibleDesde: null },
          { id: paquete.id, tipo: 'paquete', estado: 'AGOTADO', disponibleDesde: null },
          { id: accesorio.id, tipo: 'producto', estado: 'NO_APLICA', disponibleDesde: null },
        ]);
      }));
  });

  describe('compatibilidad_partes', () => {
    it('solo las verificadas y entre productos activos; con los dos ids nunca dice que no', () =>
      prueba(async (c) => {
        const cat = await categoria(c.bd);
        const silla = await producto(c.bd, cat.id);
        const [verificada, sinVerificar, inactiva] = await Promise.all([
          producto(c.bd, cat.id, { tipo: 'PARTE' }),
          producto(c.bd, cat.id, { tipo: 'PARTE' }),
          producto(c.bd, cat.id, { tipo: 'PARTE', activo: false }),
        ]);
        await c.bd.productCompatibility.createMany({
          data: [
            { productoId: silla.id, parteId: verificada.id, fuente: 'prueba', verificado: true },
            { productoId: silla.id, parteId: sinVerificar.id, fuente: 'prueba', verificado: false },
            { productoId: silla.id, parteId: inactiva.id, fuente: 'prueba', verificado: true },
          ],
        });
        const { catalogo } = servicios(c);
        const partes = await catalogo.compatibilidad({ productoId: silla.id });
        expect(partes.partes?.map((p) => p.id)).toEqual([verificada.id]);
        expect(JSON.stringify(partes)).not.toContain('fuente');
        expect(await catalogo.compatibilidad({ parteId: verificada.id })).toMatchObject({
          productos: [{ id: silla.id }],
        });
        expect(
          await catalogo.compatibilidad({ productoId: silla.id, parteId: verificada.id }),
        ).toEqual({ compatible: true });
        expect(
          await catalogo.compatibilidad({ productoId: silla.id, parteId: sinVerificar.id }),
        ).toEqual({ compatible: null });
        await expect(catalogo.compatibilidad({ parteId: inactiva.id })).rejects.toMatchObject({
          codigo: 'NO_ENCONTRADO',
        });
      }));
  });

  describe('agregar_a_cotizacion', () => {
    async function conPrecio(bd: Bd, ids: { productId?: string; bundleId?: string }) {
      const { l1, l2 } = await listas(bd);
      await bd.priceListItem.createMany({
        data: [
          { priceListId: l1, ...ids, precio: 1000 },
          { priceListId: l2, ...ids, precio: 800 },
        ],
      });
    }

    it('deja, reemplaza y quita líneas; más del stock queda sujeto a confirmación', () =>
      prueba(async (c) => {
        const cat = await categoria(c.bd);
        const silla = await producto(c.bd, cat.id, { stock: 5 });
        await conPrecio(c.bd, { productId: silla.id });
        const sesion = await sesionEn(c.bd, (await listas(c.bd)).l1);
        const { carrito } = servicios(c);

        expect(
          await carrito.fijar(sesion, { productoId: silla.id, cantidad: 2 }, 'CLIENTE'),
        ).toEqual({
          ok: true,
          lineas: [
            {
              id: silla.id,
              tipo: 'producto',
              referencia: silla.referencia,
              nombre: 'Producto del asesor',
              cantidad: 2,
              sujetaAConfirmacion: false,
              motivo: null,
            },
          ],
        });
        const mas = await carrito.fijar(sesion, { productoId: silla.id, cantidad: 6 }, 'ASESOR');
        expect(mas).toMatchObject({
          ok: true,
          lineas: [{ cantidad: 6, sujetaAConfirmacion: true, motivo: 'SOBRE_STOCK' }],
        });
        expect(JSON.stringify(mas)).not.toMatch(/stock|precio|"5"/);
        // Si se agota después de agregarla, la línea dice por qué.
        await c.bd.product.update({
          where: { id: silla.id },
          data: { estado: 'AGOTADO', stock: 0 },
        });
        expect(await carrito.lineas(sesion.id)).toMatchObject([
          { sujetaAConfirmacion: true, motivo: 'AGOTADO' },
        ]);
        expect(
          await carrito.fijar(sesion, { productoId: silla.id, cantidad: 0 }, 'CLIENTE'),
        ).toEqual({
          ok: true,
          lineas: [],
        });
        expect(await c.bd.cartItem.count({ where: { sessionId: sesion.id } })).toBe(0);
        // Cada cambio queda en el historial del carrito con quién lo hizo (ADR-043); quitar
        // algo que ya no está no deja otro.
        await carrito.fijar(sesion, { productoId: silla.id, cantidad: 0 }, 'CLIENTE');
        const eventos = await c.bd.cartEvent.findMany({
          where: { productId: silla.id },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { tipo: true, origen: true, cantidadAntes: true, cantidadDespues: true },
        });
        expect(eventos).toEqual([
          { tipo: 'AGREGAR', origen: 'CLIENTE', cantidadAntes: 0, cantidadDespues: 2 },
          { tipo: 'CANTIDAD', origen: 'ASESOR', cantidadAntes: 2, cantidadDespues: 6 },
          { tipo: 'QUITAR', origen: 'CLIENTE', cantidadAntes: 6, cantidadDespues: 0 },
        ]);
      }));

    it('rechaza lo agotado, lo que está por llegar, lo inactivo y lo que no tiene precio', () =>
      prueba(async (c) => {
        const cat = await categoria(c.bd);
        const futura = new Date(Date.now() + 10 * 24 * 60 * 60_000);
        const [agotado, proximo, inactivo, sinPrecio, otra] = await Promise.all([
          producto(c.bd, cat.id, { estado: 'AGOTADO' }),
          producto(c.bd, cat.id, { estado: 'PROXIMAMENTE', disponibleDesde: futura }),
          producto(c.bd, cat.id, { activo: false }),
          producto(c.bd, cat.id, { tipo: 'PARTE' }),
          producto(c.bd, cat.id, { tipo: 'PARTE' }),
        ]);
        const paquete = await c.bd.productBundle.create({
          data: {
            clave: `PAQ:${unico()}`,
            nombre: 'Juego de prueba',
            items: { create: [{ productId: sinPrecio.id }, { productId: otra.id }] },
          },
          select: { id: true },
        });
        await conPrecio(c.bd, { bundleId: paquete.id });
        const sesion = await sesionEn(c.bd, (await listas(c.bd)).l1);
        const { carrito } = servicios(c);
        const fijar = (productoId: string) =>
          carrito.fijar(sesion, { productoId, cantidad: 1 }, 'CLIENTE');

        expect(await fijar(agotado.id)).toEqual({ ok: false, motivo: 'AGOTADO' });
        expect(await fijar(proximo.id)).toEqual({
          ok: false,
          motivo: 'PROXIMAMENTE',
          disponibleDesde: futura.toISOString().slice(0, 10),
        });
        expect(await fijar(inactivo.id)).toEqual({ ok: false, motivo: 'NO_EXISTE' });
        expect(await fijar(sinPrecio.id)).toEqual({
          ok: false,
          motivo: 'SIN_PRECIO',
          paquetes: [{ id: paquete.id, nombre: 'Juego de prueba' }],
        });
        expect(
          await carrito.fijar(sesion, { paqueteId: paquete.id, cantidad: 3 }, 'CLIENTE'),
        ).toMatchObject({
          ok: true,
          lineas: [{ id: paquete.id, tipo: 'paquete', cantidad: 3, sujetaAConfirmacion: false }],
        });
        // Si uno de sus productos se agota, el paquete ya no entra.
        await c.bd.product.update({
          where: { id: otra.id },
          data: { estado: 'AGOTADO', stock: 0 },
        });
        expect(
          await carrito.fijar(sesion, { paqueteId: paquete.id, cantidad: 4 }, 'CLIENTE'),
        ).toEqual({
          ok: false,
          motivo: 'AGOTADO',
        });
        // Y la línea que ya estaba queda sujeta a confirmación.
        expect(await carrito.lineas(sesion.id)).toMatchObject([
          { sujetaAConfirmacion: true, motivo: 'AGOTADO' },
        ]);
      }));

    it('solo sugiere paquetes que se pueden cotizar hoy', () =>
      prueba(async (c) => {
        const cat = await categoria(c.bd);
        const [parte, buena, agotada] = await Promise.all([
          producto(c.bd, cat.id, { tipo: 'PARTE' }),
          producto(c.bd, cat.id, { tipo: 'PARTE' }),
          producto(c.bd, cat.id, { tipo: 'PARTE', estado: 'AGOTADO' }),
        ]);
        const paquete = (nombre: string, otra: string) =>
          c.bd.productBundle.create({
            data: {
              clave: `PAQ:${unico()}`,
              nombre,
              items: { create: [{ productId: parte.id }, { productId: otra, orden: 1 }] },
            },
            select: { id: true },
          });
        const [vigente, conAgotada] = await Promise.all([
          paquete('Juego vigente', buena.id),
          paquete('Juego con agotada', agotada.id),
        ]);
        await conPrecio(c.bd, { bundleId: vigente.id });
        await conPrecio(c.bd, { bundleId: conAgotada.id });
        const sesion = await sesionEn(c.bd, (await listas(c.bd)).l1);
        expect(
          await servicios(c).carrito.fijar(
            sesion,
            { productoId: parte.id, cantidad: 1 },
            'CLIENTE',
          ),
        ).toEqual({
          ok: false,
          motivo: 'SIN_PRECIO',
          paquetes: [{ id: vigente.id, nombre: 'Juego vigente' }],
        });
      }));

    it('una sesión cerrada o con otra lista no escribe en el carrito', () =>
      prueba(async (c) => {
        const cat = await categoria(c.bd);
        const silla = await producto(c.bd, cat.id);
        await conPrecio(c.bd, { productId: silla.id });
        const { l1, l2 } = await listas(c.bd);
        const { carrito, herramientas } = servicios(c);
        const opciones = { toolCallId: 'x', messages: [], context: {} };

        const cerrada = await sesionEn(c.bd, l1);
        await c.bd.clientSession.update({
          where: { id: cerrada.id },
          data: { revokedAt: new Date() },
        });
        await expect(
          carrito.fijar(cerrada, { productoId: silla.id, cantidad: 1 }, 'CLIENTE'),
        ).rejects.toMatchObject({ codigo: 'SESION_VENCIDA' });
        const h = herramientas.paraSesion(cerrada, SIN_CONVERSACION);
        expect(
          await h.agregar_a_cotizacion.execute?.({ productoId: silla.id, cantidad: 1 }, opciones),
        ).toMatchObject({ error: { codigo: 'SESION_VENCIDA' } });
        expect(await h.precio_para_cliente.execute?.({ ids: [silla.id] }, opciones)).toMatchObject({
          error: { codigo: 'SESION_VENCIDA' },
        });

        // La guardia validó la lista 2, pero el admin le cambió la lista a la sesión.
        const cambiada = await sesionEn(c.bd, l2);
        await c.bd.clientSession.update({ where: { id: cambiada.id }, data: { priceListId: l1 } });
        await expect(
          carrito.fijar(cambiada, { productoId: silla.id, cantidad: 1 }, 'CLIENTE'),
        ).rejects.toMatchObject({ codigo: 'SESION_VENCIDA' });
        expect(
          await c.bd.cartItem.count({ where: { sessionId: { in: [cerrada.id, cambiada.id] } } }),
        ).toBe(0);
      }));

    it('los ids en mayúsculas sirven igual', () =>
      prueba(async (c) => {
        const cat = await categoria(c.bd);
        const silla = await producto(c.bd, cat.id);
        await conPrecio(c.bd, { productId: silla.id });
        const sesion = await sesionEn(c.bd, (await listas(c.bd)).l1);
        const impl = servicios(c).herramientas.implementacion(sesion, SIN_CONVERSACION);
        const id = silla.id.toUpperCase();
        expect(await impl.obtenerProducto({ id })).toMatchObject({ id: silla.id });
        expect(await impl.agregarACotizacion({ productoId: id, cantidad: 1 })).toMatchObject({
          ok: true,
          lineas: [{ id: silla.id }],
        });
      }));

    it(`tope de ${LIMITES_CARRITO.lineas} líneas por sesión; cada sesión tiene su carrito`, () =>
      prueba(async (c) => {
        const cat = await categoria(c.bd);
        const productos = await Promise.all(
          Array.from({ length: LIMITES_CARRITO.lineas + 1 }, () => producto(c.bd, cat.id)),
        );
        const { l1 } = await listas(c.bd);
        await c.bd.priceListItem.createMany({
          data: productos.map((p) => ({ priceListId: l1, productId: p.id, precio: 1000 })),
        });
        const sesion = await sesionEn(c.bd, l1);
        const otra = await sesionEn(c.bd, l1);
        const { carrito } = servicios(c);
        let ultimo: ResultadoCarrito | undefined;
        for (const p of productos.slice(0, LIMITES_CARRITO.lineas)) {
          ultimo = await carrito.fijar(sesion, { productoId: p.id, cantidad: 1 }, 'CLIENTE');
        }
        expect(ultimo).toMatchObject({ ok: true });
        const extra = productos.at(-1)?.id ?? '';
        expect(await carrito.fijar(sesion, { productoId: extra, cantidad: 1 }, 'CLIENTE')).toEqual({
          ok: false,
          motivo: 'CARRITO_LLENO',
        });
        // Cambiar la cantidad de una línea que ya está sí se puede.
        expect(
          await carrito.fijar(
            sesion,
            { productoId: productos[0]?.id ?? '', cantidad: 2 },
            'CLIENTE',
          ),
        ).toMatchObject({ ok: true });
        expect(
          await carrito.fijar(otra, { productoId: extra, cantidad: 1 }, 'CLIENTE'),
        ).toMatchObject({
          ok: true,
          lineas: [{ id: extra }],
        });
        // Una línea que ya no se ve (producto desactivado) no ocupa cupo.
        await c.bd.product.update({
          where: { id: productos[1]?.id ?? '' },
          data: { activo: false },
        });
        expect(
          await carrito.fijar(sesion, { productoId: extra, cantidad: 1 }, 'CLIENTE'),
        ).toMatchObject({
          ok: true,
        });
        expect(await c.bd.cartItem.count({ where: { sessionId: sesion.id } })).toBe(
          LIMITES_CARRITO.lineas,
        );
      }));
  });

  describe('la lista sale de la sesión', () => {
    it('el mismo producto vale según la lista de cada sesión y el modelo no ve el valor', () =>
      prueba(async (c) => {
        const cat = await categoria(c.bd);
        const silla = await producto(c.bd, cat.id);
        const { l1, l2 } = await listas(c.bd);
        await c.bd.priceListItem.createMany({
          data: [
            { priceListId: l1, productId: silla.id, precio: 1000 },
            { priceListId: l2, productId: silla.id, precio: 800 },
          ],
        });
        const { herramientas } = servicios(c);
        const precioCon = async (sesion: SesionValidada) => {
          const opciones = { toolCallId: 'llamada-1', messages: [], context: {} };
          const alModelo = await herramientas
            .paraSesion(sesion, SIN_CONVERSACION)
            .precio_para_cliente.execute?.({ ids: [silla.id] }, opciones);
          const valores = await herramientas
            .implementacion(sesion, SIN_CONVERSACION)
            .precioParaCliente({ ids: [silla.id] });
          return { alModelo, valores };
        };
        const uno = await precioCon(await sesionEn(c.bd, l1));
        const dos = await precioCon(await sesionEn(c.bd, l2));
        expect(uno.valores).toEqual([{ id: silla.id, tipo: 'producto', precioSinIva: 1000 }]);
        expect(dos.valores).toEqual([{ id: silla.id, tipo: 'producto', precioSinIva: 800 }]);
        expect(JSON.stringify(uno.alModelo)).not.toMatch(/precioSinIva|1000|800/);
        expect(JSON.stringify(uno.alModelo)).toContain('"tienePrecio":true');
      }));

    it('una falla interna llega al modelo sin detalles', () =>
      prueba(async (c) => {
        const { herramientas, catalogo } = servicios(c);
        vi.spyOn(catalogo, 'disponibilidad').mockRejectedValue(new Error('detalle secreto de BD'));
        const sesion = await sesionEn(c.bd, (await listas(c.bd)).l1);
        const salida = await herramientas
          .paraSesion(sesion, SIN_CONVERSACION)
          .disponibilidad.execute?.(
            { ids: [sesion.id] },
            { toolCallId: 'x', messages: [], context: {} },
          );
        expect(salida).toMatchObject({ error: { codigo: 'NO_DISPONIBLE' } });
        expect(JSON.stringify(salida)).not.toContain('secreto');
      }));
  });
});
