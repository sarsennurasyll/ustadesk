import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { session } from '../auth/runtime.js';
import { Button, Label, useUI } from '../ui/kit.jsx';
import { staffDocumentId } from './document-qr.js';
export function DocumentScanner() {
 const { t, date, documentName } = useUI(), [permission, requestPermission] = useCameraPermissions();
 const [open, setOpen] = useState(false), [state, setState] = useState(null), [document, setDocument] = useState(null);
 const focused = useRef(false);
 useFocusEffect(useCallback(() => { focused.current = true; return () => { focused.current = false; setOpen(false); }; }, []));
 async function scan({ data }) {
  setOpen(false); setDocument(null);
  const id = staffDocumentId(data);
  if (!id) { setState('documentQrInvalid'); return; }
  setState('loading');
  try {
   const result = await session.request({ url: '/api/v1/documents/' + id });
   setDocument(result.data.data); setState(null);
  } catch { setState('documentQrUnavailable'); }
 }
 return <View style={{ gap: 8 }}><Button testID="document-scan-open" onPress={async () => { setDocument(null); setState(null); const allowed = permission?.granted || (await requestPermission()).granted; if (!focused.current) return; if (allowed) setOpen(true); else setState('documentQrPermission'); }}>{t('documentQrScan')}</Button>
 {open && <><CameraView testID="document-camera" style={{ height: 300 }} barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={scan} /><Button onPress={() => setOpen(false)}>{t('close')}</Button></>}
 {state && <Label>{t(state)}</Label>}{document && <Label>{documentName(document.type, document.locale)} · {date(document.createdAt)}</Label>}
 </View>;
}
