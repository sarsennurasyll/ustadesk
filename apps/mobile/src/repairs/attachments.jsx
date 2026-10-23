import { useRef, useState } from 'react';
import { Image, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as Crypto from 'expo-crypto';
import { File } from 'expo-file-system';
import { useMutation, useQuery } from '@tanstack/react-query';
import { session, queryClient } from '../auth/runtime.js';
import { Button, Label, State, useUI } from '../ui/kit.jsx';
export function Attachments({ org, repairId }) {
 const { t } = useUI();
 const [draft, setDraft] = useState(null), [error, setError] = useState(false), [progress, setProgress] = useState(0), [preview, setPreview] = useState(null), [page, setPage] = useState(1);
 const busy = useRef(false);
 const root = '/api/v1/repairs/' + repairId + '/attachments';
 const key = ['repairs', org, repairId, 'attachments'];
 const list = useQuery({ queryKey: [...key, page], queryFn: async ({ signal }) => (await session.request({ url: root + '?page=' + page, signal })).data.data });
 const mutation = useMutation({ mutationFn: async ({ action, item }) => {
  if (action === 'upload') {
   const file = draft.file ?? new File(draft.uri);
   if (!file.size || file.size > 8 * 1024 * 1024) throw new Error('Invalid size');
   const bytes = await file.arrayBuffer();
   await session.request({ method: 'post', url: root + '?requestId=' + draft.requestId, data: bytes, headers: { 'Content-Type': draft.mime }, onUploadProgress: event => setProgress(Math.min(100, Math.round(100 * event.loaded / (event.total || bytes.byteLength || 1)))) });
   setDraft(null);
  } else if (action === 'remove') {
   await session.request({ method: 'delete', url: root + '/' + item.id });
   setPreview(null);
  } else {
   const result = await session.request({ url: root + '/' + item.id + '/download' });
   setPreview(result.data.data.url);
  }
  if (action !== 'preview') await queryClient.invalidateQueries({ queryKey: key });
 } });
 async function run(action, item) {
  if (busy.current) return;
  busy.current = true; setError(false); setProgress(0);
  try { await mutation.mutateAsync({ action, item }); } catch { setError(true); } finally { busy.current = false; }
 }
 async function choose(camera) {
  if (busy.current) return;
  busy.current = true; setError(false);
  try {
   const permission = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
   if (!permission.granted) throw new Error('Permission denied');
   const options = { mediaTypes: ['images'], quality: 0.75, exif: false, allowsMultipleSelection: false };
   const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
   if (!result.canceled) {
    const asset = result.assets[0];
    if (asset.fileSize > 8 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(asset.mimeType)) throw new Error('Unsupported image');
    setDraft({ uri: asset.uri, file: asset.file, mime: asset.mimeType, requestId: Crypto.randomUUID() });
   }
  } catch { setError(true); } finally { busy.current = false; }
 }
 return <View style={{ gap: 8 }}><Label>{t('repairPhotos')}</Label>
 {list.isPending && <State kind={list.fetchStatus === 'paused' ? 'offline' : 'loading'} />}
 {list.isError && <State kind={list.data ? 'cachedError' : 'error'} onRetry={() => list.refetch()} />}
 {list.data?.items.length === 0 && <State kind="empty" />}
 {list.data?.items.map(item => <View key={item.id}><Label>{item.mime} · {Math.ceil(item.size / 1024)} KB</Label><Button disabled={mutation.isPending} onPress={() => run('preview', item)}>{t('viewPhoto')}</Button><Button disabled={mutation.isPending} onPress={() => run('remove', item)}>{t('removePhoto')}</Button></View>)}
 {preview && <><Image accessibilityLabel={t('repairPhotos')} source={{ uri: preview }} style={{ width: '100%', height: 220 }} resizeMode="contain" onError={() => { setPreview(null); setError(true); }} /><Button onPress={() => setPreview(null)}>{t('cancel')}</Button></>}
 <Button disabled={page === 1 || mutation.isPending} onPress={() => setPage(page - 1)}>{t('previous')}</Button>
 <Button disabled={!list.data || page * 20 >= list.data.pagination.total || mutation.isPending} onPress={() => setPage(page + 1)}>{t('next')}</Button>
 <Button disabled={mutation.isPending} onPress={() => choose(false)}>{t('choosePhoto')}</Button>
 <Button disabled={mutation.isPending} onPress={() => choose(true)}>{t('takePhoto')}</Button>
 {draft && <><Image accessibilityLabel={t('repairPhotos')} source={{ uri: draft.uri }} style={{ width: 120, height: 120 }} /><Button disabled={mutation.isPending} onPress={() => run('upload')}>{t('uploadPhoto')}</Button><Button disabled={mutation.isPending} onPress={() => setDraft(null)}>{t('cancel')}</Button></>}
 {mutation.isPaused ? <State kind="offline" /> : mutation.isPending && <Label>{t('loading')} {progress}%</Label>}
 {error && <Label>{t('photoError')}</Label>}
 </View>;
}
