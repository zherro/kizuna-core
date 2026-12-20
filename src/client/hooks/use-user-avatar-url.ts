'use client';

import { useEffect, useState } from 'react';

/**
 * Props do <img> do avatar: sem Referer (as fotos do Google, lh3.googleusercontent.com, vêm do
 * login OAuth e costumam falhar com Referer de outra origem) e `onError` para cair nas iniciais.
 */
export function avatarImgProps(onError: () => void) {
  return { referrerPolicy: 'no-referrer' as const, onError };
}

export type UserProfileBasics = {
  /** `user_data.avatar_url`; string vazia enquanto carrega, sem foto ou com erro. */
  avatarUrl: string;
  /** `user_data.full_name`; string vazia enquanto carrega, sem nome ou com erro. */
  fullName: string;
};

/**
 * Foto e nome do perfil do usuário logado, numa só leitura de `user_data` (a mesma que a foto já
 * fazia). Vazio enquanto carrega, sem `userId` ou com erro de rede.
 */
export function useUserProfileBasics(
  userId: string | number | null | undefined
): UserProfileBasics {
  // Guarda de quem é a resposta: trocar de conta na mesma aba não mostra o perfil do anterior, e
  // sem `userId` volta vazio sem precisar de setState dentro do efeito.
  const [lido, setLido] = useState<{ userId: string | number; basics: UserProfileBasics } | null>(
    null
  );

  useEffect(() => {
    if (!userId) return;
    let active = true;
    fetch('/api/resources/user_data?page=1&pageSize=1')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { items?: Array<{ avatarUrl?: unknown; fullName?: unknown }> } | null) => {
        const item = d?.items?.[0];
        if (!active || !item) return;
        setLido({
          userId,
          basics: {
            avatarUrl: typeof item.avatarUrl === 'string' ? item.avatarUrl : '',
            fullName: typeof item.fullName === 'string' ? item.fullName.trim() : '',
          },
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [userId]);

  return userId && lido?.userId === userId ? lido.basics : VAZIO;
}

const VAZIO: UserProfileBasics = { avatarUrl: '', fullName: '' };

/**
 * URL da foto do usuário logado (`user_data.avatar_url`); string vazia enquanto carrega,
 * sem foto ou sem `userId`. Erros de rede contam como "sem foto".
 */
export function useUserAvatarUrl(userId: string | number | null | undefined): string {
  return useUserProfileBasics(userId).avatarUrl;
}
