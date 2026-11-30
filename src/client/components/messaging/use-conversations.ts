'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatConversationSummary } from '../../../types';
import { fetchConversations } from './messaging-api';
import { useMessagingConfig } from './use-messaging-config';

/**
 * `initialItems`: 1ª página já lida no servidor (a página do chat passa) — a lista aparece na hora,
 * sem esperar a 1ª chamada do cliente; o polling segue atualizando por cima.
 */
export function useConversations(initialItems?: ChatConversationSummary[]) {
  const cfg = useMessagingConfig();
  const [items, setItems] = useState<ChatConversationSummary[]>(initialItems ?? []);
  const [loading, setLoading] = useState(initialItems === undefined);
  const [error, setError] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const refresh = useCallback(async () => {
    try {
      const page = await fetchConversations();
      setItems(page.items);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // busca inicial + assina o polling da lista — sincronização com o backend (setState só após
    // o await dentro de refresh), não um setState derivável de render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh();
    const loop = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      refresh();
    };
    timerRef.current = setInterval(loop, cfg.pollIdleMs);
    const onVisible = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh, cfg.pollIdleMs]);

  const markReadLocally = useCallback((uid: string) => {
    setItems((prev) => prev.map((c) => (c.uid === uid ? { ...c, unreadCount: 0 } : c)));
  }, []);

  return { items, loading, error, refresh, markReadLocally };
}
