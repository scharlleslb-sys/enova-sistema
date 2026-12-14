import { createTheme, type MantineColorsTuple } from '@mantine/core';

/*
 * Identidade visual Enova.
 * ATENÇÃO: o verde abaixo é PROVISÓRIO até recebermos a logo e o código do verde original
 * (Configurações > Dados da Empresa, Etapa 2). Basta trocar a escala "enova".
 */
const enova: MantineColorsTuple = [
  '#e9f8ee',
  '#d4eedc',
  '#a6dcb6',
  '#75c98e',
  '#4db96c',
  '#35b057',
  '#27ab4c',
  '#1a963d',
  '#0f8534',
  '#007328',
];

export const GRAPHITE = '#23272e';
export const GRAPHITE_LIGHT = '#2f343c';

export const theme = createTheme({
  primaryColor: 'enova',
  primaryShade: 7,
  colors: { enova },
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
