import { createTheme, type MantineColorsTuple, type MantineThemeOverride } from '@mantine/core';
import { isHexColor } from '@enova/contracts';

/*
 * Identidade visual Enova.
 * #006359 é o verde original, medido nos arquivos oficiais da logo (docs/marca).
 * Se outra cor for cadastrada em Configurações > Dados da Empresa, a escala é gerada a partir dela.
 */
export const DEFAULT_BRAND_COLOR = '#006359';

export const GRAPHITE = '#23272e';
export const GRAPHITE_LIGHT = '#2f343c';

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex([r, g, b]: [number, number, number]): string {
  return (
    '#' +
    [r, g, b]
      .map((c) =>
        Math.round(Math.max(0, Math.min(255, c)))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

function mix(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/**
 * Gera as 10 tonalidades usadas pelo Mantine a partir de uma cor.
 * A cor informada fica exatamente na posição 7 (a usada em botões e destaques).
 */
export function brandScale(hex: string): MantineColorsTuple {
  const base = hexToRgb(isHexColor(hex) ? hex : DEFAULT_BRAND_COLOR);
  const white: [number, number, number] = [255, 255, 255];
  const black: [number, number, number] = [0, 0, 0];
  const lighten = [0.92, 0.82, 0.64, 0.46, 0.3, 0.18, 0.08];
  const tones = lighten.map((t) => rgbToHex(mix(base, white, t)));
  tones.push(rgbToHex(base), rgbToHex(mix(base, black, 0.12)), rgbToHex(mix(base, black, 0.24)));
  return tones as unknown as MantineColorsTuple;
}

export function buildTheme(brandColor: string | null | undefined): MantineThemeOverride {
  return createTheme({
    primaryColor: 'enova',
    primaryShade: 7,
    colors: { enova: brandScale(brandColor ?? DEFAULT_BRAND_COLOR) },
    fontFamily: "'Segoe UI', Inter, system-ui, -apple-system, Roboto, sans-serif",
    headings: { fontFamily: "'Segoe UI', Inter, system-ui, sans-serif", fontWeight: '600' },
    defaultRadius: 'md',
    components: {
      Card: { defaultProps: { withBorder: true, radius: 'md', shadow: 'xs', padding: 'lg' } },
      Button: { defaultProps: { radius: 'md' } },
      TextInput: { defaultProps: { radius: 'md' } },
      PasswordInput: { defaultProps: { radius: 'md' } },
    },
  });
}
