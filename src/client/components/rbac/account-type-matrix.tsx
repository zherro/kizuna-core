'use client';

import { useMemo, useState } from 'react';
import { Info, Loader2 } from 'lucide-react';
import { useToast } from '../../hooks/use-toast';
import { cn } from '../../../lib/utils';
import { callRbacRpc } from './rbac-rpc';
import type { AccountTypeOverviewRow, AccountTypePermissionRow } from './account-type-data';

/** Uma coluna da matriz: um tipo de conta (código de `auth.fn_auth__account_type`). */
export type AccountTypeColumn = {
  code: string;
  label: string;
  singular: string;
  plural: string;
};

/** Uma linha: um módulo em português = um conjunto de permissões do catálogo. */
export type AccountTypeModule = {
  key: string;
  label: string;
  description?: string;
  permissionIds: number[];
};

type Props = {
  columns: AccountTypeColumn[];
  modules: AccountTypeModule[];
  initialRows: AccountTypePermissionRow[];
  overview: AccountTypeOverviewRow[];
};

type Pergunta = { column: AccountTypeColumn; module: AccountTypeModule; ligar: boolean };

const cellKey = (code: string, moduleKey: string) => `${code}:${moduleKey}`;

function contas(n: number, column: AccountTypeColumn) {
  return `${n} ${n === 1 ? column.singular : column.plural}`;
}

/**
 * Matriz "o que cada tipo de conta vê" (sql/0122). Linhas = módulos, colunas = tipos de conta.
 * Desligar grava `allowed = false` para todas as permissões do módulo
 * (`auth.fn_rbac__set_account_type_permissions`); ligar apaga as linhas (volta a valer o perfil).
 * Sempre pede confirmação dizendo quantas contas são afetadas. No celular (abaixo de `sm`) mostra
 * um tipo de conta por vez, com um seletor; no computador, a tabela com a 1ª coluna fixa.
 */
export function AccountTypeMatrix({ columns, modules, initialRows, overview }: Props) {
  const { success, error } = useToast();

  const [off, setOff] = useState<Set<string>>(() => {
    const denied = new Set(
      initialRows.filter((r) => !r.allowed).map((r) => `${r.account_type}:${r.permission_id}`)
    );
    const s = new Set<string>();
    for (const c of columns) {
      for (const m of modules) {
        if (m.permissionIds.some((id) => denied.has(`${c.code}:${id}`))) s.add(cellKey(c.code, m.key));
      }
    }
    return s;
  });
  const [pergunta, setPergunta] = useState<Pergunta | null>(null);
  const [salvando, setSalvando] = useState<string | null>(null);
  const [tipoCelular, setTipoCelular] = useState(columns[0]?.code ?? '');

  const usuarios = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of overview) map.set(row.account_type, row.users);
    return map;
  }, [overview]);

  const ligado = (code: string, key: string) => !off.has(cellKey(code, key));

  async function confirmar() {
    if (!pergunta) return;
    const { column, module, ligar } = pergunta;
    const k = cellKey(column.code, module.key);
    setSalvando(k);
    const res = await callRbacRpc('fn_rbac__set_account_type_permissions', {
      p_account_type: column.code,
      p_permission_ids: module.permissionIds,
      p_allowed: ligar,
    });
    setSalvando(null);
    setPergunta(null);
    if (!res.ok) {
      error(res.message ?? 'Não foi possível salvar. Tente de novo.');
      return;
    }
    setOff((prev) => {
      const s = new Set(prev);
      if (ligar) s.delete(k);
      else s.add(k);
      return s;
    });
    success(
      ligar
        ? `“${module.label}” voltou para ${column.plural}.`
        : `“${module.label}” saiu para ${column.plural}.`
    );
  }

  const interruptor = (column: AccountTypeColumn, module: AccountTypeModule, className?: string) => {
    const on = ligado(column.code, module.key);
    const k = cellKey(column.code, module.key);
    return (
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={`${module.label} para ${column.plural}: ${on ? 'ligado' : 'desligado'}`}
        disabled={salvando === k || module.permissionIds.length === 0}
        onClick={() => setPergunta({ column, module, ligar: !on })}
        className={cn(
          'inline-flex min-h-11 items-center gap-2 rounded-full px-2 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
          on ? 'text-foreground' : 'text-muted-foreground',
          className
        )}
      >
        <span
          aria-hidden
          className={cn(
            'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors',
            on ? 'bg-primary' : 'bg-muted-foreground/30'
          )}
        >
          <span
            className={cn(
              'absolute h-5 w-5 rounded-full bg-background shadow transition-transform',
              on ? 'translate-x-[1.375rem]' : 'translate-x-0.5'
            )}
          />
        </span>
        {salvando === k ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        ) : (
          <span>{on ? 'Ligado' : 'Desligado'}</span>
        )}
      </button>
    );
  };

  const colunaCelular = columns.find((c) => c.code === tipoCelular) ?? columns[0];

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-2 rounded-[var(--ui-radius-card-sm,0.5rem)] bg-muted/40 px-3 py-3 text-sm text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <p>
          Desligar um módulo tira de <strong className="text-foreground">todas</strong> as contas
          daquele tipo, na hora: no próximo toque a pessoa vê “Este recurso não está disponível
          para a sua conta”. O dono (root) sempre tem tudo.
        </p>
      </div>

      {/* Celular: um tipo de conta por vez. */}
      <div className="sm:hidden">
        <p className="mb-2 text-sm font-medium text-foreground">Tipo de conta</p>
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Tipo de conta">
          {columns.map((c) => {
            const ativo = c.code === colunaCelular?.code;
            return (
              <button
                key={c.code}
                type="button"
                aria-pressed={ativo}
                onClick={() => setTipoCelular(c.code)}
                className={cn(
                  'flex min-h-12 flex-col items-start justify-center rounded-[var(--ui-radius-card-sm,0.5rem)] px-3 py-2 text-left transition-colors',
                  ativo
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-card text-foreground shadow-[var(--shadow-soft-1,0_1px_2px_rgb(0_0_0/0.08))]'
                )}
              >
                <span className="text-[15px] font-semibold">{c.label}</span>
                <span className={cn('text-[13px]', ativo ? 'opacity-90' : 'text-muted-foreground')}>
                  {contas(usuarios.get(c.code) ?? 0, c)}
                </span>
              </button>
            );
          })}
        </div>

        {colunaCelular ? (
          <ul className="mt-4 space-y-2">
            {modules.map((m) => (
              <li
                key={m.key}
                className="flex items-center justify-between gap-3 rounded-[var(--ui-radius-card-sm,0.5rem)] bg-card px-3 py-2 shadow-[var(--shadow-soft-1,0_1px_2px_rgb(0_0_0/0.08))]"
              >
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold text-foreground">{m.label}</p>
                  {m.description ? (
                    <p className="text-[13px] text-muted-foreground">{m.description}</p>
                  ) : null}
                </div>
                {interruptor(colunaCelular, m, 'shrink-0')}
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {/* Computador: tabela com a 1ª coluna fixa. */}
      <div className="hidden w-full overflow-x-auto rounded-[var(--ui-radius-card-compact,0.75rem)] bg-card shadow-[var(--shadow-soft-2,0_1px_3px_rgb(0_0_0/0.1))] sm:block">
        <table className="w-full min-w-[640px] border-collapse text-sm">
          <thead>
            <tr className="bg-muted/50">
              <th className="sticky left-0 z-10 bg-muted px-4 py-3 text-left font-semibold">
                Módulo
              </th>
              {columns.map((c) => (
                <th key={c.code} className="px-3 py-3 text-center font-semibold">
                  <span className="block">{c.label}</span>
                  <span className="block text-xs font-normal text-muted-foreground">
                    {contas(usuarios.get(c.code) ?? 0, c)}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {modules.map((m) => (
              <tr key={m.key} className="odd:bg-muted/15">
                <td className="sticky left-0 z-10 bg-card px-4 py-2.5">
                  <p className="font-semibold text-foreground">{m.label}</p>
                  {m.description ? (
                    <p className="text-xs text-muted-foreground">{m.description}</p>
                  ) : null}
                </td>
                {columns.map((c) => (
                  <td key={c.code} className="px-2 py-1 text-center">
                    {interruptor(c, m)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {pergunta ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
          <button
            type="button"
            aria-label="Fechar"
            className="absolute inset-0 bg-black/40"
            onClick={() => (salvando ? null : setPergunta(null))}
          />
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="modulo-confirmar-titulo"
            className="relative w-full max-w-md rounded-t-2xl bg-card p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-[var(--shadow-soft-3,0_8px_24px_rgb(0_0_0/0.18))] sm:rounded-2xl sm:pb-5"
          >
            <p id="modulo-confirmar-titulo" className="text-lg font-semibold text-foreground">
              {pergunta.ligar
                ? `Isto devolve “${pergunta.module.label}” a ${contas(
                    usuarios.get(pergunta.column.code) ?? 0,
                    pergunta.column
                  )}.`
                : `Isto tira “${pergunta.module.label}” de ${contas(
                    usuarios.get(pergunta.column.code) ?? 0,
                    pergunta.column
                  )}.`}
            </p>
            <p className="mt-2 text-sm text-muted-foreground">
              {pergunta.ligar
                ? 'Elas voltam a ver no próximo toque, sem precisar sair e entrar.'
                : 'Quem estiver usando vê “Este recurso não está disponível para a sua conta” no próximo toque. Dá para ligar de novo quando quiser.'}
            </p>
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={Boolean(salvando)}
                onClick={() => setPergunta(null)}
                className="min-h-11 rounded-full px-4 text-sm font-medium text-foreground hover:bg-muted"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={Boolean(salvando)}
                onClick={confirmar}
                className={cn(
                  'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold',
                  pergunta.ligar
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-destructive text-white'
                )}
              >
                {salvando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                {pergunta.ligar
                  ? `Devolver “${pergunta.module.label}”`
                  : `Tirar “${pergunta.module.label}”`}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
