import { describe, expect, it } from 'vitest';
import { uuid7 } from './uuid7.js';

describe('uuid7', () => {
  it('es un UUID v7 con la hora en los primeros 48 bits', () => {
    const id = uuid7(0x0190_1234_5678);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(id.slice(0, 13)).toBe('01901234-5678');
  });

  it('dos ids del mismo milisegundo son distintos', () => {
    expect(uuid7(1)).not.toBe(uuid7(1));
  });
});
