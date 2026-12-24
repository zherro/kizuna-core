'use client';

import { MonitorCog } from 'lucide-react';
import { toast } from 'sonner';
import { useOnDemand } from '../hooks/use-on-demand';
import { Button } from './ui/button';

const importMenu = () => import('./preferences-fab-menu').then((m) => m.PreferencesFabMenu);

/**
 * Botão flutuante de tema, cor e idioma. Fica em toda página, então só o botão vai junto dela; o menu
 * (`preferences-fab-menu.tsx`, ~21 KB com o dropdown) é baixado no primeiro toque e já abre.
 */
export function PreferencesFab() {
  const [Menu, loadMenu] = useOnDemand(importMenu);
  if (Menu) return <Menu />;

  return (
    <div className="fixed right-4 bottom-[calc(var(--mobile-tab-h,0px)+1rem)] z-50 md:bottom-4">
      <Button
        variant="outline"
        size="icon"
        aria-label="Preferences"
        aria-haspopup="menu"
        onClick={() =>
          void loadMenu().then((ok) => {
            if (!ok) toast.error('Sem conexão. Tente de novo.');
          })
        }
      >
        <MonitorCog className="h-4 w-4" />
      </Button>
    </div>
  );
}
