import { useQuery } from '@tanstack/react-query';
import { SYSTEM_TEXT_KEYS, SYSTEM_TEXTS, type SystemTextsDTO } from '@enova/contracts';
import { call } from './api';

const DEFAULTS = Object.fromEntries(SYSTEM_TEXT_KEYS.map((k) => [k, SYSTEM_TEXTS[k].default])) as SystemTextsDTO;

/** Textos padrão em uso (Configurações › Textos padrão). Enquanto carrega, usa os originais. */
export function useSystemTexts(): SystemTextsDTO {
  const q = useQuery({ queryKey: ['texts'], queryFn: () => call('texts.get'), staleTime: 60_000 });
  return q.data?.values ?? DEFAULTS;
}
