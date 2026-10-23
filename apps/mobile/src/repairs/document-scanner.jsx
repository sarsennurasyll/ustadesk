import { useState } from 'react';
import { View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { session } from '../auth/runtime.js';
import { Button, Label, useUI } from '../ui/kit.jsx';
import { staffDocumentId } from './document-qr.js';
export function DocumentScanner() {
 const { t } = useUI(), [permission, requestPermission] = useCameraPermissions();
 const [open, setOpen] = useState(false), [state, setState] = useState(null), [document, setDocument] = useState(null);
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
 return <View style={{ gap: 8 }}><Button onPress={async () => { setDocument(null); setState(null); const allowed = permission?.granted || (await requestPermission()).granted; if (allowed) setOpen(true); else setState('documentQrPermission'); }}>{t('documentQrScan')}</Button>
 {open && <><CameraView style={{ height: 300 }} barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={scan} /><Button onPress={() => setOpen(false)}>{t('close')}</Button></>}
 {state && <Label>{t(state)}</Label>}{document && <Label>{document.type} · {document.locale} · {document.createdAt}</Label>}
 </View>;
}
