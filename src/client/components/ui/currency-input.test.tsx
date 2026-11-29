// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { CurrencyInput, formatBRL, formatBRLEditable, parseBRL } from './currency-input';

afterEach(cleanup);

describe('valor em reais (digitado como no papel)', () => {
  it('parseBRL: dígitos são reais, vírgula separa os centavos', () => {
    expect(parseBRL('180')).toBe(180);
    expect(parseBRL('180,50')).toBe(180.5);
    expect(parseBRL('180,5')).toBe(180.5);
    expect(parseBRL('180,')).toBe(180);
    expect(parseBRL('12')).toBe(12);
    expect(parseBRL('0,99')).toBe(0.99);
    expect(parseBRL('')).toBe(0);
    expect(parseBRL('abc')).toBe(0);
  });

  it('parseBRL: ponto de milhar e ponto decimal de teclado sem vírgula', () => {
    expect(parseBRL('1.500')).toBe(1500);
    expect(parseBRL('1.234,50')).toBe(1234.5);
    expect(parseBRL('1.234.567')).toBe(1234567);
    expect(parseBRL('180.50')).toBe(180.5);
    expect(parseBRL('180.5')).toBe(180.5);
    expect(parseBRL('R$ 99,9')).toBe(99.9);
    // centavos além de 2 dígitos são descartados; reais limitados a 12 dígitos
    expect(parseBRL('10,999')).toBe(10.99);
    expect(parseBRL('9'.repeat(20))).toBe(999999999999);
  });

  it('formatBRL e formatBRLEditable', () => {
    expect(formatBRL(1234.5)).toBe('1.234,50');
    expect(formatBRL(180)).toBe('180,00');
    expect(formatBRLEditable(180)).toBe('180');
    expect(formatBRLEditable(180.5)).toBe('180,50');
    expect(formatBRLEditable(1500)).toBe('1500');
    expect(formatBRLEditable(0)).toBe('');
  });

  function Harness({ onValue, initial = 0 }: { onValue?: (v: number) => void; initial?: number }) {
    const [value, setValue] = useState(initial);
    return (
      <CurrencyInput
        aria-label="valor"
        value={value}
        onValueChange={(v) => {
          setValue(v);
          onValue?.(v);
        }}
      />
    );
  }

  it('"180" vira R$ 180,00 (não R$ 1,80) e formata ao sair do campo', () => {
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    const input = screen.getByLabelText('valor') as HTMLInputElement;
    expect(input.inputMode).toBe('decimal');

    fireEvent.focus(input);
    for (const next of ['1', '18', '180']) {
      fireEvent.change(input, { target: { value: next } });
    }
    expect(input.value).toBe('180');
    expect(onValue).toHaveBeenLastCalledWith(180);

    fireEvent.blur(input);
    expect(input.value).toBe('180,00');
  });

  it('"180,50" vira R$ 180,50; backspace apaga só o último caractere', () => {
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    const input = screen.getByLabelText('valor') as HTMLInputElement;
    fireEvent.focus(input);
    for (const next of ['1', '18', '180', '180,', '180,5', '180,50']) {
      fireEvent.change(input, { target: { value: next } });
    }
    expect(input.value).toBe('180,50');
    expect(onValue).toHaveBeenLastCalledWith(180.5);

    fireEvent.change(input, { target: { value: '180,5' } });
    expect(input.value).toBe('180,5');
    expect(onValue).toHaveBeenLastCalledWith(180.5);
    fireEvent.change(input, { target: { value: '18' } });
    expect(onValue).toHaveBeenLastCalledWith(18);
  });

  it('ao focar um valor salvo, mostra o número editável', () => {
    render(<Harness initial={250} />);
    const input = screen.getByLabelText('valor') as HTMLInputElement;
    expect(input.value).toBe('250,00');
    fireEvent.focus(input);
    expect(input.value).toBe('250');
  });

  it('desabilitado não recebe digitação', () => {
    render(<CurrencyInput aria-label="v" value={0} onValueChange={() => {}} disabled />);
    expect((screen.getByLabelText('v') as HTMLInputElement).disabled).toBe(true);
  });
});
