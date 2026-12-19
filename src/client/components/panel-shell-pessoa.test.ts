import { describe, expect, it } from 'vitest';
import { contatoResumido, nomeDoCartao, primeiroNomeDoPerfil } from './panel-shell-pessoa';

describe('primeiroNomeDoPerfil', () => {
  it('pega só o primeiro nome', () => {
    expect(primeiroNomeDoPerfil('  Maria   da Silva ')).toBe('Maria');
    expect(primeiroNomeDoPerfil('Élio')).toBe('Élio');
  });
  it('recusa o que não é nome (celular mascarado, e-mail, vazio)', () => {
    expect(primeiroNomeDoPerfil('(65) 9****-9977')).toBeNull();
    expect(primeiroNomeDoPerfil('maria@exemplo.com')).toBeNull();
    expect(primeiroNomeDoPerfil('')).toBeNull();
    expect(primeiroNomeDoPerfil(null)).toBeNull();
  });
});

describe('contatoResumido', () => {
  it('celular: DDD e os 4 últimos', () => {
    expect(contatoResumido('+5565984059977')).toBe('(65) ****-9977');
    expect(contatoResumido('65984059977')).toBe('(65) ****-9977');
    expect(contatoResumido('(65) 98405-9977')).toBe('(65) ****-9977');
    expect(contatoResumido('+556533221100')).toBe('(65) ****-1100');
  });
  it('e-mail: só o começo e @***', () => {
    expect(contatoResumido('maria.silva@exemplo.com')).toBe('maria.silva@***');
  });
  it('outros logins passam iguais', () => {
    expect(contatoResumido('12.345.678/0001-90')).toBe('12.345.678/0001-90');
    expect(contatoResumido('123456')).toBe('123456');
    expect(contatoResumido('')).toBeNull();
  });
});

describe('nomeDoCartao', () => {
  it('perfil primeiro, depois a sessão, depois "Meu perfil"', () => {
    expect(nomeDoCartao('Maria Silva', '(65) 9****-9977')).toBe('Maria');
    expect(nomeDoCartao('', 'João Souza')).toBe('João');
    expect(nomeDoCartao('', '(65) 9****-9977')).toBe('Meu perfil');
  });
});
