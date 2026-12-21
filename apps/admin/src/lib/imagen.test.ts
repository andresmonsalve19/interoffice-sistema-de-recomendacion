import { describe, expect, it } from 'vitest';
import { problemaImagen } from './imagen';

describe('imagen de un producto', () => {
  it('admite JPG, PNG y WebP de hasta 5 MB', () => {
    const tope = 5 * 1024 * 1024;
    expect(problemaImagen({ type: 'image/png', size: tope })).toBeNull();
    expect(problemaImagen({ type: 'image/png', size: tope + 1 })).toContain('5 MB');
    expect(problemaImagen({ type: 'image/svg+xml', size: 10 })).toContain('JPG');
    expect(problemaImagen({ type: 'image/webp', size: 0 })).toContain('vacío');
  });
});
