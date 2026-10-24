import { useCallback, useRef, useState } from 'react';
import { BackHandler, Keyboard, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Button, Sheet, useUI } from './kit.jsx';

export function useBackAction(enabled, action) {
 const latest = useRef(action);
 latest.current = action;
 useFocusEffect(useCallback(() => {
  if (!enabled) return;
  const listener = BackHandler.addEventListener('hardwareBackPress', () => { latest.current(); return true; });
  return () => listener.remove();
 }, [enabled]));
}

// Keep visited forms mounted: hiding a panel must not discard a draft or a
// locked, unconfirmed payment/stock request's original idempotency key.
export function useSections(initial) {
 const [state, setState] = useState({ active: initial, visited: [initial] });
 return { ...state, select(id) {
  Keyboard.dismiss();
  setState(previous => ({ active: id, visited: previous.visited.includes(id) ? previous.visited : [...previous.visited, id] }));
 } };
}
export function Panel({ id, state, children }) {
 if (!state.visited.includes(id)) return null;
 const visible = state.active === id;
 return <View style={{ display: visible ? 'flex' : 'none', gap: 12 }} accessibilityElementsHidden={!visible} importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}>{children}</View>;
}
export function SectionMenu({ sections, state }) {
 const { t } = useUI();
 const [open, setOpen] = useState(false);
 return <>
  <Button testID="repair-sections" expanded={open} onPress={() => { Keyboard.dismiss(); setOpen(true); }}>{t('repairSection')}: {t(sections.find(section => section.id === state.active)?.label)}</Button>
  <Sheet visible={open} title={t('repairSection')} onClose={() => setOpen(false)}>
   {sections.map(section => <Button key={section.id} testID={'repair-section-' + section.id} selected={state.active === section.id} onPress={() => { state.select(section.id); setOpen(false); }}>{t(section.label)}</Button>)}
  </Sheet>
 </>;
}
