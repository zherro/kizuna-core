'use client';

import dynamic from 'next/dynamic';

/**
 * O cabeçalho compacto só é usado por quem escolhe `KIZUNA_HEADER_VARIANT=compact`. Carregado à parte
 * para não pesar em quem usa o clássico. O `dynamic` precisa estar num Client Component: chamado de um
 * Server Component, o Next não separa o código.
 */
export const TopbarCompact = dynamic(() => import('./topbar-compact').then((m) => m.TopbarCompact));
