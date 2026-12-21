import { describe, expect, it } from 'vitest';
import { esCelular } from './celular';

const WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36';
const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18 Safari';

describe('esCelular', () => {
  it('un computador usa WhatsApp Web, también con pantalla táctil', () => {
    const escritorio = { userAgentData: { mobile: false } };
    expect(esCelular({ userAgent: WINDOWS, maxTouchPoints: 0, ...escritorio })).toBe(false);
    expect(esCelular({ userAgent: WINDOWS, maxTouchPoints: 10, ...escritorio })).toBe(false);
    expect(esCelular({ userAgent: MAC, maxTouchPoints: 0 })).toBe(false);
  });

  it('un celular o una tableta usa la aplicación', () => {
    const android = 'Mozilla/5.0 (Linux; Android 15; Tablet) Chrome/143.0 Safari/537.36';
    expect(
      esCelular({ userAgent: android, maxTouchPoints: 5, userAgentData: { mobile: false } }),
    ).toBe(true);
    expect(esCelular({ userAgent: '(iPhone; CPU iPhone OS 18_0)', maxTouchPoints: 5 })).toBe(true);
    // Un iPad pide las páginas como si fuera un Mac.
    expect(esCelular({ userAgent: MAC, maxTouchPoints: 5 })).toBe(true);
  });
});
