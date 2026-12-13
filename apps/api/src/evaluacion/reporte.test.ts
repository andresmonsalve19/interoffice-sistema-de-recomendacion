import { describe, expect, it } from 'vitest';
import {
  type CasoReporte,
  compararCorridas,
  esquemaReporte,
  type Reporte,
  reporteMarkdown,
} from './reporte.js';

const HUELLA = 'a'.repeat(64);

const caso = (id: string, aprobado: boolean, fallas: string[] = []): CasoReporte => ({
  id,
  titulo: `Caso ${id}`,
  aprobado,
  fallas: aprobado ? [] : fallas.length > 0 ? fallas : ['carrito'],
  tokensEntrada: 100,
  tokensSalida: 50,
});

const reporte = (casos: CasoReporte[], extra: Partial<Reporte> = {}): Reporte => ({
  versionSet: 2,
  huellaSet: HUELLA,
  fecha: '2026-12-18T10:00:00.000Z',
  puntaje: Math.round((casos.filter((c) => c.aprobado).length / casos.length) * 10_000) / 100,
  minimo: 85,
  aprobado: false,
  promptVersionId: null,
  modelos: [{ agente: 'ASESOR', proveedor: 'OPENAI', modelo: 'modelo-a' }],
  casos,
  ...extra,
});

describe('compararCorridas', () => {
  it('separa los casos que empeoraron, mejoraron y siguen fallando', () => {
    const base = reporte([caso('D01', true), caso('D02', false), caso('D03', false)]);
    const actual = reporte([caso('D01', false), caso('D02', true), caso('D03', false)]);
    const c = compararCorridas(actual, base);
    expect(c.comparable).toBe(true);
    expect(c.empeoraron.map((x) => x.id)).toEqual(['D01']);
    expect(c.mejoraron.map((x) => x.id)).toEqual(['D02']);
    expect(c.siguenFallando.map((x) => x.id)).toEqual(['D03']);
    expect(c.deltaPuntaje).toBe(0);
    expect(c.modelosCambiaron).toBe(false);
  });

  it('marca los casos que están en una sola corrida', () => {
    const base = reporte([caso('D01', true), caso('D02', true)]);
    const actual = reporte([caso('D02', true), caso('D40', true)]);
    const c = compararCorridas(actual, base);
    expect(c.soloEnActual).toEqual(['D40']);
    expect(c.soloEnBase).toEqual(['D01']);
  });

  it('no compara caso a caso entre versiones o huellas distintas del set', () => {
    const base = reporte([caso('D01', true)], { versionSet: 1 });
    const actual = reporte([caso('D01', false)]);
    const c = compararCorridas(actual, base);
    expect(c.comparable).toBe(false);
    expect(c.motivo).toMatch(/v1.*v2/);
    expect(c.empeoraron).toEqual([]);
    expect(c.deltaPuntaje).toBe(-100);

    const otraHuella = compararCorridas(
      actual,
      reporte([caso('D01', true)], { huellaSet: 'b'.repeat(64) }),
    );
    expect(otraHuella.comparable).toBe(false);
    expect(otraHuella.motivo).toMatch(/huella/);
  });

  it('nota el cambio de modelo', () => {
    const base = reporte([caso('D01', true)]);
    const actual = reporte([caso('D01', true)], {
      modelos: [{ agente: 'ASESOR', proveedor: 'OPENAI', modelo: 'modelo-b' }],
    });
    expect(compararCorridas(actual, base).modelosCambiaron).toBe(true);
  });
});

describe('reporteMarkdown', () => {
  it('resume la corrida y lista los casos que fallan sin romper la tabla', () => {
    const md = reporteMarkdown(
      reporte([caso('D01', true), caso('D02', false, ['prohibido:a|b'])], { puntaje: 50 }),
    );
    expect(md).toContain('## Set dorado v2: no aprobado');
    expect(md).toContain('**50 %** (1 de 2; mínimo 85 %)');
    expect(md).toContain('| D02 | Caso D02 | prohibido:a\\|b |');
    expect(md).not.toContain('| D01 |');
  });

  it('con base, muestra el cambio de puntaje y los casos que empeoraron', () => {
    const base = reporte([caso('D01', true), caso('D02', true)]);
    const actual = reporte([caso('D01', true), caso('D02', false)]);
    const md = reporteMarkdown(actual, base);
    expect(md).toContain('100 % → 50 % (-50 puntos)');
    expect(md).toContain('#### Empeoraron (1)');
    expect(md).toContain('| D02 | Caso D02 | carrito |');
  });

  it('con una base de otro set, lo dice en vez de comparar caso a caso', () => {
    const md = reporteMarkdown(
      reporte([caso('D01', true)]),
      reporte([caso('D01', true)], { versionSet: 1 }),
    );
    expect(md).toContain('Los casos no se comparan uno a uno');
    expect(md).not.toContain('Ningún caso cambió');
  });
});

describe('esquemaReporte', () => {
  it('acepta un reporte bien formado y rechaza uno alterado', () => {
    const bueno = reporte([caso('D01', true)]);
    expect(esquemaReporte.safeParse(bueno).success).toBe(true);
    expect(esquemaReporte.safeParse({ ...bueno, huellaSet: 'x' }).success).toBe(false);
    expect(esquemaReporte.safeParse({ ...bueno, puntaje: 101 }).success).toBe(false);
  });
});
