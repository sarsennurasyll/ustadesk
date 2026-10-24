import { useEffect, useRef, useState } from 'react';
import { TextInput } from 'react-native';
import { kztToMinor, minorToInput } from '@ustadesk/shared/presentation';
import { useUI } from './kit.jsx';

// RHF/domain value remains integer tiyn. Keep the user's partial decimal draft
// until an external reset/revision changes that value; never multiply a float.
export function MoneyInput({ value, onChange, nullable = false, ...props }) {
 const { colors } = useUI();
 const [text, setText] = useState(() => minorToInput(value)), last = useRef(value);
 useEffect(() => { if (!Object.is(value, last.current)) { last.current = value; setText(minorToInput(value)); } }, [value]);
 return <TextInput {...props} keyboardType="decimal-pad" value={text} style={{ color: colors.text, borderWidth: 1, borderColor: colors.border, minHeight: 48, padding: 12, borderRadius: 8 }} onChangeText={next => {
  setText(next); const minor = nullable && !next.trim() ? null : kztToMinor(next);
  last.current = minor; onChange(minor);
 }} />;
}
