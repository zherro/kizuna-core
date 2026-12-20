import { describe, expect, it } from 'vitest';
import { ehImpersonada, mensagemSoLeitura, verComoBloqueia } from './ver-como';

describe('verComoBloqueia', () => {
  it('libera métodos de leitura', () => {
    expect(verComoBloqueia('GET', '/painel')).toBe(false);
    expect(verComoBloqueia('HEAD', '/api/x')).toBe(false);
    expect(verComoBloqueia('OPTIONS', '/api/x')).toBe(false);
  });
  it('bloqueia escrita', () => {
    expect(verComoBloqueia('POST', '/api/resources/services')).toBe(true);
    expect(verComoBloqueia('PATCH', '/api/chat/conversations/u/read')).toBe(true);
    expect(verComoBloqueia('DELETE', '/api/x')).toBe(true);
    expect(verComoBloqueia('POST', '/painel/contratacoes/1')).toBe(true);
  });
  it('libera a allowlist (método sem diferenciar caixa)', () => {
    expect(verComoBloqueia('POST', '/api/admin/ver-como/sair')).toBe(false);
    expect(verComoBloqueia('POST', '/api/auth/logout')).toBe(false);
    expect(verComoBloqueia('post', '/api/auth/logout')).toBe(false);
  });
  it('não permite iniciar outra impersonação de dentro', () => {
    expect(verComoBloqueia('POST', '/api/admin/ver-como')).toBe(true);
  });
  it('path da allowlist é exato, sem barra final', () => {
    expect(verComoBloqueia('POST', '/api/auth/logout/')).toBe(true);
  });
});

describe('mensagemSoLeitura', () => {
  it('usa o nome', () => {
    expect(mensagemSoLeitura('Ana')).toBe('Modo só leitura: você está vendo como Ana. Nada foi salvo.');
  });
  it('fallback sem nome', () => {
    expect(mensagemSoLeitura(undefined)).toContain('este usuário');
    expect(mensagemSoLeitura('  ')).toContain('este usuário');
  });
});

describe('ehImpersonada', () => {
  it('detecta o claim', () => {
    expect(ehImpersonada({ impersonado_por: 'x' })).toBe(true);
    expect(ehImpersonada({})).toBe(false);
    expect(ehImpersonada(null)).toBe(false);
    expect(ehImpersonada(undefined)).toBe(false);
  });
});
