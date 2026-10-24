import { create } from 'zustand';
import ru from './i18n/ru.js';
import kk from './i18n/kk.js';
import en from './i18n/en.js';
export const dictionaries = { ru, kk, en };
export const localeLabels = { ru: 'Русский', kk: 'Қазақша', en: 'English' };
export function translate(locale, key) { return (dictionaries[locale] || ru)[key] ?? ru[key] ?? key; }
const locales = ['ru', 'kk', 'en'], themes = ['light', 'dark', 'system'];
function savedPreferences(raw) {
  try {
    const value = JSON.parse(raw);
    if (!value || value.version !== 1 || Array.isArray(value)) return {};
    return { ...(locales.includes(value.locale) ? { locale: value.locale } : {}),
      ...(themes.includes(value.theme) ? { theme: value.theme } : {}) };
  } catch { return {}; }
}

// Portable controller; the native adapter is attached once by root bootstrap.
// Persist an explicit allowlist, never Zustand state/actions or session data.
export function createPreferencesController({ storage } = {}) {
  let adapter = storage, hydration, reading, writes = Promise.resolve(), revision = 0, needsRead = true;
  const touched = new Set();
  const store = create(() => ({
    locale: 'ru', theme: 'system', hydrated: false, persistenceStatus: 'loading',
    setLocale: locale => change('locale', locale, locales),
    setTheme: theme => change('theme', theme, themes),
    retryPersistence: () => needsRead ? load() : persist(),
  }));
  function change(field, value, allowed) {
    if (!allowed.includes(value)) throw new Error('Unsupported ' + field);
    touched.add(field); revision++;
    store.setState({ [field]: value });
    if (store.getState().hydrated && !needsRead) persist();
  }
  function persist() {
    const current = store.getState(), version = revision;
    const payload = JSON.stringify({ version: 1, locale: current.locale, theme: current.theme });
    store.setState({ persistenceStatus: 'saving' });
    writes = writes.then(() => adapter.write(payload)).then(() => {
      if (version === revision) store.setState({ persistenceStatus: 'idle' });
    }).catch(() => {
      if (version === revision) store.setState({ persistenceStatus: 'save-error' });
    });
    return writes;
  }
  function load() {
    if (reading) return reading;
    store.setState({ persistenceStatus: 'loading' });
    reading = (async () => { try {
      const saved = savedPreferences(await adapter.read());
      const restored = Object.fromEntries(Object.entries(saved).filter(([key]) => !touched.has(key)));
      needsRead = false;
      store.setState({ ...restored, hydrated: true, persistenceStatus: 'idle' });
      if (touched.size) await persist();
    } catch {
      // A failed read must not overwrite an unread record with default values.
      needsRead = true;
      store.setState({ hydrated: true, persistenceStatus: 'read-error' });
    } })().finally(() => { reading = undefined; });
    return reading;
  }
  return { store,
    hydrate(nativeStorage) {
      if (hydration) return hydration;
      adapter ??= nativeStorage;
      if (!adapter || typeof adapter.read !== 'function' || typeof adapter.write !== 'function') throw new Error('Preference storage required');
      hydration = load();
      return hydration;
    },
    async whenIdle() { await hydration; await reading; await writes; },
  };
}
export const preferences = createPreferencesController();
export const usePreferences = preferences.store;
