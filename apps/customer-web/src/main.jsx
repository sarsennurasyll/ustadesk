/* global window, document */
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { messages, trackingToken, trackingQr, responseState, money } from './model.js';
import './style.css';
import { Notice } from './notice.jsx';
import { ApprovalPortal } from './approval.jsx';
import { statusLabel } from './status.js';
import { formatDateTime, documentLabel } from '@ustadesk/shared/presentation';
function Portal() {
 const [locale, setLocale] = useState('ru'), [state, setState] = useState('loading'), [data, setData] = useState(null), [qr, setQr] = useState(null), [revision, refresh] = useState(0);
 const token = trackingToken(window.location.pathname), t = messages[locale];
 const base = '/api/v1/public/tracking/' + token + '/portal';
 useEffect(() => {
  document.documentElement.lang = locale;
 }, [locale]);
 useEffect(() => {
  const controller = new AbortController();
  let active = true;
  setData(null); setQr(null); setState('loading');
  if (!token) { setState('unavailable'); return () => controller.abort(); }
  (async () => {
   try {
    const response = await fetch(base, { signal: controller.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) { if (active) setState(responseState(response.status)); return; }
    const body = await response.json();
    const detailsResponse = await fetch(base + '/details', { signal: controller.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!detailsResponse.ok) { if (active) setState(responseState(detailsResponse.status)); return; }
    body.data.details = (await detailsResponse.json()).data;
    if (active) { setData(body.data); setState('ready'); }
    const image = await trackingQr(window.location.origin, token);
    if (active) setQr(image);
   } catch (error) { if (active && error.name !== 'AbortError') { setData(null); setState('error'); } }
  })();
  // Revalidate capabilities; never retain a previous successful view after a failed refresh.
  const timer = window.setTimeout(() => refresh(value => value + 1), 30000);
  return () => { active = false; controller.abort(); window.clearTimeout(timer); };
 }, [base, token, revision]);
 return <main><header><strong>UstaDesk</strong><select aria-label="Language" value={locale} onChange={event => setLocale(event.target.value)}>{Object.keys(messages).map(lang => <option key={lang}>{lang}</option>)}</select></header><h1>{t.title}</h1>
  <button onClick={() => refresh(value => value + 1)}>{t.retry}</button>
  <Notice state={state} locale={locale} />
  {state === 'ready' && data && <>
   <section><h2>{data.orderNumber}</h2><p>{[data.device.type, data.device.manufacturer, data.device.model].join(' ')}</p><p>{t.status}: {statusLabel(data.status, locale)}</p></section>
   <section><h2>{data.details.workshop.name}</h2><p>{data.details.workshop.contact || t.empty}</p><p>{t.expectedAt}: {formatDateTime(data.details.expectedAt, locale)}</p><h3>{t.history}</h3>{data.details.history.map((item, index) => <p key={index}>{statusLabel(item.toStatus, locale)} · {formatDateTime(item.createdAt, locale)}</p>)}</section>
   <section><h2>{t.estimate}</h2>{data.estimate ? <><p>{data.estimate.approved ? t.approved : t.proposed} · v{data.estimate.version}</p><strong>{money(data.estimate.totalMinor, locale)}</strong><ul>{data.estimate.items.map((item, index) => <li key={index}>{item.description} × {item.quantity}: {money(item.totalMinor, locale)}</li>)}</ul></> : <p>{t.empty}</p>}</section>
   <section><h2>{t.photos}</h2><div className="photos">{data.photos.map(item => <img key={item.id} src={base + '/photos/' + item.id} alt={t.photos} referrerPolicy="no-referrer" loading="lazy" />)}</div>{!data.photos.length && <p>{t.empty}</p>}</section>
   <section><h2>{t.documents}</h2>{data.documents.map(item => <p key={item.id}><a href={base + '/documents/' + item.id} referrerPolicy="no-referrer">{documentLabel(item.type, item.locale, locale)} · PDF</a></p>)}{!data.documents.length && <p>{t.empty}</p>}</section>
   {qr && <section><h2>{t.qr}</h2><img className="qr" src={qr} alt={t.qr} /></section>}
  </>}
 </main>;
}
createRoot(document.getElementById('root')).render(React.createElement(window.location.pathname.startsWith('/approval/') ? ApprovalPortal : Portal));
