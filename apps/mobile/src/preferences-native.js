import * as SecureStore from 'expo-secure-store';
import { preferences } from './preferences.js';

const key = 'ustadesk.preferences.v1';
const storage = {
  read: () => SecureStore.getItemAsync(key),
  write: value => SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }),
};
export const hydratePreferences = () => preferences.hydrate(storage);
