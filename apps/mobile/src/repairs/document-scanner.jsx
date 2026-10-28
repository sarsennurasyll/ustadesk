import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { session } from '../auth/runtime.js';
import { Button, Label, useUI } from '../ui/kit.jsx';
import { staffDocumentId } from './document-qr.js';
export function DocumentScanner({ onOpenRepair }) {
 const { t, date, documentName } = useUI(), [permission, requestPermission] = useCameraPermissions();
 const [open, setOpen] = useState(false), [state, setState] = useState(null), [document, setDocument] = useState(null);
 const focused = useRef(false), scanning = useRef(false), pending = useRef(null);
 useFocusEffect(useCallback(() => { focused.current = true; return () => { focused.current = false; pending.current?.abort(); setOpen(false); }; }, []));
 async function scan({ data }) {
  if (scanning.current || !focused.current) return;
  scanning.current = true;
  setOpen(false); setDocument(null);
  const id = staffDocumentId(data);
  if (!id) { setState('documentQrInvalid'); scanning.current = false; return; }
  setState('loading');
  const controller = new AbortController(); pending.current = controller;
  try {
   const result = await session.request({ url: '/api/v1/documents/' + id, signal: controller.signal });
   if (!focused.current || controller.signal.aborted) return;
   setDocument(result.data.data); setState(null);
   if (onOpenRepair && result.data.data.repairOrderId) onOpenRepair(result.data.data.repairOrderId);
  } catch { if (focused.current && !controller.signal.aborted) setState('documentQrUnavailable'); }
  finally { if (pending.current === controller) pending.current = null; scanning.current = false; }
 }
 return <View style={{ gap: 8 }}><Button testID="document-scan-open" onPress={async () => { setDocument(null); setState(null); const allowed = permission?.granted || (await requestPermission()).granted; if (!focused.current) return; if (allowed) setOpen(true); else setState('documentQrPermission'); }}>{t('documentQrScan')}</Button>
 {open && <><CameraView testID="document-camera" style={{ height: 300 }} barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={scan} /><Button onPress={() => setOpen(false)}>{t('close')}</Button></>}
 {state && <Label>{t(state)}</Label>}{document && <Label>{documentName(document.type, document.locale)} · {date(document.createdAt)}</Label>}
 </View>;
}
