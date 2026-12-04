import { describe, expect, it } from 'vitest';
import { maskCnpj, normalizeCnpj, validateCnpj, validateCpf, validateDocument } from './validate-doc';

/*
 * Regra oficial do CNPJ alfanumérico (IN RFB 2.229/2024): 12 primeiras posições 0-9/A-Z, 2
 * dígitos verificadores numéricos, módulo 11 com valor do caractere = ASCII - 48.
 * Fontes: Receita Federal, "Perguntas e Respostas CNPJ Alfanumérico" (perguntas 2, 14, 17, 23) e
 * SERPRO, "Cálculo dos dígitos verificadores de CNPJ alfanumérico".
 */
describe('validateCnpj', () => {
  it('aceita o exemplo oficial de cálculo (Receita e SERPRO)', () => {
    expect(validateCnpj('12.ABC.345/01DE-35')).toBe(true);
    expect(validateCnpj('12ABC34501DE35')).toBe(true);
  });

  it('aceita raiz e/ou ordem com letras (perguntas 23 do FAQ)', () => {
    expect(validateCnpj('AA345678/000A-29')).toBe(true);
    expect(validateCnpj('12.345.678/000A-08')).toBe(true);
  });

  it('o Ex1 do FAQ (AA345678/0003-29) não fecha a conta: o DV certo é 86', () => {
    expect(validateCnpj('AA345678/0003-29')).toBe(false);
    expect(validateCnpj('AA345678/0003-86')).toBe(true);
  });

  it('segue aceitando o numérico, com ou sem máscara', () => {
    expect(validateCnpj('12.345.678/0001-95')).toBe(true);
    expect(validateCnpj('11222333000181')).toBe(true);
  });

  it('aceita minúsculas (digitação no celular)', () => {
    expect(validateCnpj('12.abc.345/01de-35')).toBe(true);
  });

  it('recusa dígito verificador errado', () => {
    expect(validateCnpj('12ABC34501DE36')).toBe(false);
    expect(validateCnpj('12ABC34501DE45')).toBe(false);
    expect(validateCnpj('11222333000182')).toBe(false);
  });

  it('recusa letra trocada (o dígito não fecha)', () => {
    expect(validateCnpj('12ABD34501DE35')).toBe(false);
  });

  it('recusa letra nos dígitos verificadores, tamanho errado e repetidos', () => {
    expect(validateCnpj('12ABC34501DE3A')).toBe(false);
    expect(validateCnpj('12ABC34501DEA5')).toBe(false);
    expect(validateCnpj('12ABC34501DE3')).toBe(false);
    expect(validateCnpj('12ABC34501DE355')).toBe(false);
    expect(validateCnpj('00000000000000')).toBe(false);
    expect(validateCnpj('11111111111111')).toBe(false);
    expect(validateCnpj('')).toBe(false);
  });

  it('validateDocument usa a mesma regra', () => {
    expect(validateDocument('cnpj', '12.ABC.345/01DE-35')).toBe(true);
  });
});

describe('normalizeCnpj / maskCnpj', () => {
  it('forma canônica: sem máscara, maiúsculas', () => {
    expect(normalizeCnpj(' 12.abc.345/01de-35 ')).toBe('12ABC34501DE35');
  });

  it('máscara enquanto digita', () => {
    expect(maskCnpj('12')).toBe('12');
    expect(maskCnpj('12a')).toBe('12.A');
    expect(maskCnpj('12abc345')).toBe('12.ABC.345');
    expect(maskCnpj('12abc34501de35')).toBe('12.ABC.345/01DE-35');
    expect(maskCnpj('11222333000181')).toBe('11.222.333/0001-81');
  });

  it('corta o excesso e não deixa letra no dígito verificador', () => {
    expect(maskCnpj('11.222.333/0001-8199')).toBe('11.222.333/0001-81');
    expect(maskCnpj('12ABC34501DEX3Y5')).toBe('12.ABC.345/01DE-35');
  });
});

describe('validateCpf (não muda)', () => {
  it('continua ignorando o que não é dígito', () => {
    expect(validateCpf('123.456.789-09')).toBe(true);
    expect(validateCpf('CPF 123.456.789-09')).toBe(true);
    expect(validateCpf('12345678900')).toBe(false);
  });
});
