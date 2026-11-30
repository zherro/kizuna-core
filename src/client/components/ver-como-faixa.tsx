'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '../providers/auth-provider';

/**
 * Faixa fixa no topo enquanto o root está vendo o painel como outro usuário (só leitura).
 * Só aparece se a sessão for impersonada (`user.impersonado_por_nome`).
 */
export function VerComoFaixa() {
  const { user } = useAuth();
  const [saindo, setSaindo] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const impersonando = Boolean(user?.impersonado_por_nome);

  // Publica a altura da faixa (`--ver-como-h`) e marca o <html> para o CSS do app empurrar
  // menus fixos/sticky para baixo dela (ver `html[data-ver-como]` no globals.css).
  useEffect(() => {
    const el = ref.current;
    if (!impersonando || !el) return;
    const root = document.documentElement;
    const medir = () => root.style.setProperty('--ver-como-h', `${el.offsetHeight}px`);
    medir();
    root.setAttribute('data-ver-como', '');
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(medir);
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      root.removeAttribute('data-ver-como');
      root.style.removeProperty('--ver-como-h');
    };
  }, [impersonando]);

  if (!user?.impersonado_por_nome) return null;

  async function voltar() {
    setSaindo(true);
    try {
      const res = await fetch('/api/admin/ver-como/sair', { method: 'POST' });
      if (res.status === 400) {
        // visão já expirou: o proxy já devolveu a sessão do root
        window.location.assign('/painel');
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { redirect?: string; message?: string };
      if (!res.ok || !data.redirect) {
        toast.error(data.message ?? 'Não foi possível voltar para a sua conta. Tente de novo.');
        setSaindo(false);
        return;
      }
      window.location.assign(data.redirect);
    } catch {
      toast.error('Não foi possível voltar para a sua conta. Tente de novo.');
      setSaindo(false);
    }
  }

  return (
    <div
      ref={ref}
      role="status"
      className="sticky top-0 z-[100] flex items-center justify-between gap-3 bg-warning px-4 py-2 text-sm font-medium text-black shadow-[var(--shadow-soft-1)]"
    >
      <span className="min-w-0">
        Você está vendo como <strong className="font-medium underline">{user.display_name}</strong> ·
        só leitura
      </span>
      <button
        type="button"
        onClick={voltar}
        disabled={saindo}
        className="min-h-11 shrink-0 whitespace-nowrap rounded-xl bg-black/15 px-3 text-sm font-medium text-black disabled:opacity-60"
      >
        Voltar para minha conta
      </button>
    </div>
  );
}
