'use client';

import { useState, type ComponentType } from 'react';

/**
 * Peça que só é baixada quando a pessoa pede (uma janela, um menu). A diferença para o `next/dynamic` é
 * a falha: lá, internet caindo no meio do toque derruba a página inteira; aqui `load()` devolve `false`,
 * a tela continua de pé e o próximo toque tenta de novo.
 *
 *   const [LocationModal, loadLocationModal] = useOnDemand(importLocationModal);
 */
export function useOnDemand<P>(
  importer: () => Promise<ComponentType<P>>
): [ComponentType<P> | null, () => Promise<boolean>] {
  const [Component, setComponent] = useState<ComponentType<P> | null>(null);

  async function load(): Promise<boolean> {
    if (Component) return true;
    try {
      const loaded = await importer();
      setComponent(() => loaded);
      return true;
    } catch {
      return false;
    }
  }

  return [Component, load];
}
