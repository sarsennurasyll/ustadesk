import { create } from 'zustand';
import ru from './i18n/ru.js';
import kk from './i18n/kk.js';
import en from './i18n/en.js';
export const dictionaries = { ru, kk, en };
export const localeLabels = { ru: 'Русский', kk: 'Қазақша', en: 'English' };
export function translate(locale, key) { return (dictionaries[locale] || ru)[key] ?? ru[key] ?? key; }
export const usePreferences = create((set) => ({
  locale: 'ru', theme: 'system',
  setLocale: (locale) => { if (!dictionaries[locale]) throw new Error('Unsupported locale'); set({ locale }); },
  setTheme: (theme) => { if (!['light', 'dark', 'system'].includes(theme)) throw new Error('Unsupported theme'); set({ theme }); },
}));
