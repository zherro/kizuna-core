'use client';

import { MapPin, ChevronDown, Loader2 } from 'lucide-react';
import { useUserLocation } from '../hooks/use-user-location';
import { useViewingCity } from './viewing-city';

/**
 * Botão da cidade no cabeçalho (parece um select). Fica fora de `location-modal.tsx` porque aparece em
 * toda página, e a janela de escolher só é baixada quando a pessoa toca nele.
 */
export function LocationTrigger({ onClick }: { onClick: () => void }) {
  const { location, status } = useUserLocation();
  const viewing = useViewingCity();
  // A cidade escolhida pela pessoa vence; a da página (anúncio com cidade na URL) só entra quando
  // não há nenhuma escolhida — senão abrir uma notícia de Cuiabá "trocava" a cidade de quem está em
  // Várzea Grande. A diferença entre as duas continua no convite (`CityInvite`) e no seletor.
  const isDetecting = status === 'detecting' && !location && !viewing;
  const shown =
    location ??
    (viewing
      ? {
          cityName: viewing.cityName,
          stateName: viewing.stateName,
          stateCode: viewing.stateCode,
          source: 'manual' as const,
        }
      : null);

  return (
    <button
      onClick={onClick}
      disabled={isDetecting}
      aria-label="Selecionar localização"
      className="inline-flex h-9 items-center gap-1.5 rounded-[var(--ui-radius-pill,0.375rem)] border border-input bg-primary/5 px-2.5 text-[15px] font-medium text-primary outline-none transition-colors hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
    >
      {isDetecting ? (
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
      ) : (
        <MapPin className="h-3.5 w-3.5 shrink-0 text-primary" />
      )}

      <span className="max-w-[96px] truncate sm:max-w-[150px]">
        {isDetecting ? (
          <span className="text-muted-foreground">Detectando...</span>
        ) : shown ? (
          <>
            <span className="font-medium">{shown.cityName || shown.stateName}</span>
            {shown.cityName && <span className="text-muted-foreground">, {shown.stateCode}</span>}
            {shown.source === 'ip' && (
              <span className="ml-1 text-[10px] text-muted-foreground/70">~</span>
            )}
          </>
        ) : (
          <span className="text-muted-foreground">Selecionar local</span>
        )}
      </span>

      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
    </button>
  );
}
