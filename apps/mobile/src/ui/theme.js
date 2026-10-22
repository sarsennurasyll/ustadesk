export const palettes = {
  light: { background: '#F8FAFC', surface: '#FFFFFF', text: '#0F172A', muted: '#475569', primary: '#2563EB', border: '#CBD5E1', danger: '#B91C1C' },
  dark: { background: '#0F172A', surface: '#1E293B', text: '#F8FAFC', muted: '#CBD5E1', primary: '#93C5FD', border: '#475569', danger: '#FCA5A5' },
};
export function resolveTheme(preference, system) { return preference === 'system' ? (system === 'dark' ? 'dark' : 'light') : (preference === 'dark' ? 'dark' : 'light'); }
