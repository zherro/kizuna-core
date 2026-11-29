'use client';

import * as React from 'react';
import { cn } from '../../../lib/utils';

/** Reais inteiros aceitos (até 999.999.999.999) — o resto do texto é descartado. */
const MAX_INTEGER_DIGITS = 12;

/** `1234.5` → `"1.234,50"`. */
export function formatBRL(value: number): string {
  return (Math.round((value || 0) * 100) / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/**
 * Valor → texto para editar: sem separador de milhar e sem ",00" à toa (`180` → `"180"`,
 * `180.5` → `"180,50"`, `0` → `""`). É o que aparece quando o campo ganha o foco.
 */
export function formatBRLEditable(value: number): string {
  const cents = Math.round((value || 0) * 100);
  if (!cents) return '';
  const reais = Math.trunc(cents / 100);
  const rest = Math.abs(cents % 100);
  return rest ? `${reais},${String(rest).padStart(2, '0')}` : String(reais);
}

/**
 * Texto digitado → valor em reais, do jeito que uma pessoa escreve dinheiro:
 * `"180"` → 180, `"180,5"` → 180,50, `"1.500"` → 1500, `"1.500,90"` → 1500,90, `"R$ 99,9"` → 99,90.
 *
 * - vírgula é sempre o separador dos centavos (pt-BR); o que vier depois dela conta até 2 dígitos;
 * - sem vírgula, o ponto é milhar (`1.500`) — a não ser que seja o último e tenha 1 ou 2 dígitos
 *   depois (`180.50`, teclado numérico que só tem ponto), aí vale como centavos.
 */
export function parseBRL(text: string): number {
  const clean = String(text ?? '').replace(/[^\d.,]/g, '');
  if (!/\d/.test(clean)) return 0;

  let intPart: string;
  let decPart = '';
  const comma = clean.lastIndexOf(',');
  if (comma >= 0) {
    intPart = clean.slice(0, comma);
    decPart = clean.slice(comma + 1);
  } else {
    const dot = clean.lastIndexOf('.');
    const after = dot >= 0 ? clean.slice(dot + 1).replace(/\D/g, '') : '';
    if (dot >= 0 && after.length > 0 && after.length <= 2) {
      intPart = clean.slice(0, dot);
      decPart = after;
    } else {
      intPart = clean;
    }
  }

  const reais = intPart.replace(/\D/g, '').slice(0, MAX_INTEGER_DIGITS);
  const cents = decPart.replace(/\D/g, '').slice(0, 2).padEnd(2, '0');
  return Number(reais || '0') + Number(cents) / 100;
}

/** Só os caracteres que fazem sentido num valor (dígitos, uma vírgula, pontos de milhar). */
function sanitize(text: string): string {
  const kept = text.replace(/[^\d.,]/g, '');
  const comma = kept.indexOf(',');
  if (comma < 0) return kept;
  // Uma vírgula só; depois dela, no máximo 2 dígitos.
  return `${kept.slice(0, comma)},${kept.slice(comma + 1).replace(/\D/g, '').slice(0, 2)}`;
}

export type CurrencyInputProps = Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'type'
> & {
  /** Valor em reais (ex.: `1234.5`). `0` mostra o placeholder. */
  value: number;
  onValueChange: (value: number) => void;
};

/**
 * Input monetário em reais, digitado da esquerda pra direita como no papel: `180` é R$ 180,00 e
 * `180,50` é R$ 180,50 (antes a máscara enchia pela direita em centavos e "180" virava R$ 1,80).
 * Enquanto edita, mostra o que a pessoa digitou; ao sair do campo, formata (`1.500,00`).
 * Teclado numérico com vírgula no celular (`inputMode="decimal"`). Controlado por número em
 * reais, sem símbolo dentro do texto — o "R$" é um prefixo visual.
 */
export function CurrencyInput({
  value,
  onValueChange,
  className,
  onFocus,
  onBlur,
  ...props
}: CurrencyInputProps) {
  /** Texto em edição; `null` = campo sem foco (mostra o valor formatado). */
  const [draft, setDraft] = React.useState<string | null>(null);
  const formatted = value ? formatBRL(value) : '';
  // Se o valor mudou por fora durante a edição (ex.: "A combinar", sugestão da IA), vale o de fora.
  const shown =
    draft !== null && Math.round(parseBRL(draft) * 100) === Math.round((value || 0) * 100)
      ? draft
      : draft !== null
        ? formatBRLEditable(value)
        : formatted;

  return (
    <div className="relative">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted-foreground"
      >
        R$
      </span>
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={shown}
        placeholder="0,00"
        onFocus={(event) => {
          setDraft(formatBRLEditable(value));
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setDraft(null);
          onBlur?.(event);
        }}
        onChange={(event) => {
          const next = sanitize(event.target.value);
          setDraft(next);
          onValueChange(parseBRL(next));
        }}
        className={cn(
          'flex h-10 w-full rounded-[var(--ui-radius-field,0.375rem)] border border-input bg-background py-2 pr-3 pl-9 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
          className
        )}
        {...props}
      />
    </div>
  );
}
