import { describe, it, expect } from 'vitest';
import { paraBuscar } from './texto';

describe('paraBuscar', () => {
  it('ignora tildes, mayúsculas y espacios de los costados', () => {
    expect(paraBuscar('  Azúcar LEDESMA ')).toBe('azucar ledesma');
    expect(paraBuscar('Caña')).toBe('cana');
    expect(paraBuscar(undefined)).toBe('');
  });
});
