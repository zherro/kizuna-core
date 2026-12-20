import { describe, expect, it } from 'vitest';
import { maskSecretPath } from './path-mask';

describe('maskSecretPath', () => {
  it('código do convite vira /convite/:codigo (inclusive subrotas)', () => {
    expect(maskSecretPath('/convite/aB3-_xYz0123456789abcdef')).toBe('/convite/:codigo');
    expect(maskSecretPath('/convite/abc')).toBe('/convite/:codigo');
    expect(maskSecretPath('/convite/abc/aceitar')).toBe('/convite/:codigo/aceitar');
  });

  it('/convite sozinho e rotas parecidas não mudam', () => {
    expect(maskSecretPath('/convite')).toBe('/convite');
    expect(maskSecretPath('/convites/abc')).toBe('/convites/abc');
  });

  it('hex longo e token base64url em qualquer rota; UUID (endereço do anúncio) fica', () => {
    expect(maskSecretPath('/anuncios/0b8f2c1e-5d4a-4f6b-9c2d-1a2b3c4d5e6f')).toBe(
      '/anuncios/0b8f2c1e-5d4a-4f6b-9c2d-1a2b3c4d5e6f'
    );
    expect(maskSecretPath('/x/' + 'a1'.repeat(16))).toBe('/x/:token');
    expect(maskSecretPath('/redefinir/AbCdEfGhIjKlMnOpQrSt12')).toBe('/redefinir/:token');
  });

  it('slugs públicos (minúsculos com hífen) ficam como estão', () => {
    for (const p of [
      '/',
      '/anuncios/encanador-joao-silva-centro-cuiaba-mt',
      '/cuiaba-mt',
      '/contratar/agua-e-gas',
      '/prestador/maria-eletricista-varzea-grande',
    ]) {
      expect(maskSecretPath(p)).toBe(p);
    }
  });

  it('resultado continua válido para o CHECK do banco (começa com / e até 200)', () => {
    const out = maskSecretPath('/convite/' + 'A'.repeat(180));
    expect(out.startsWith('/')).toBe(true);
    expect(out.length).toBeLessThanOrEqual(200);
  });
});
