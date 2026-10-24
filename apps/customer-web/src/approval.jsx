/* global window, document */
import React, { useEffect, useRef, useState } from 'react';
import { approvalCapability, approvalMessages, decisionAttempt } from './approval.js';
import { messages, money } from './model.js';
import { formatDateTime } from '@ustadesk/shared/presentation';
export function ApprovalPortal() {
 const capability = useRef(approvalCapability(window.location.pathname, window.location.hash));
 const [locale, setLocale] = useState('ru'), [data, setData] = useState(null), [state, setState] = useState('loading');
 const [decision, setDecision] = useState('APPROVE'), [comment, setComment] = useState(''), [confirmed, setConfirmed] = useState(false), [busy, setBusy] = useState(false);
 const attempt = useRef(null), t = approvalMessages[locale];
 const base = '/api/v1/public/approvals/' + capability.current?.id;
 const options = () => ({ cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', headers: { 'X-Approval-Token': capability.current?.token } });
 useEffect(() => { document.documentElement.lang = locale; }, [locale]);
 useEffect(() => {
  if (!capability.current) { setState('unavailable'); return; }
  const controller = new AbortController();
  fetch(base, { ...options(), signal: controller.signal }).then(async response => {
   if (!response.ok) { setState(response.status === 429 ? 'limited' : 'unavailable'); return; }
   const body = await response.json(); setData(body.data); setState(body.data.decision ? 'saved' : 'ready');
  }).catch(error => { if (error.name !== 'AbortError') setState('error'); });
  return () => controller.abort();
 }, []);
 async function submit(event) {
  event.preventDefault();
  if (!confirmed || busy || !data || state === 'saved') return;
  attempt.current = decisionAttempt(attempt.current, data.version, decision, comment, () => crypto.randomUUID());
  setBusy(true);
  try {
   const response = await fetch(base + '/decision', { ...options(), method: 'POST', headers: { ...options().headers, 'Content-Type': 'application/json' }, body: JSON.stringify(attempt.current.payload) });
   if (!response.ok) { setState(response.status === 429 ? 'limited' : response.status >= 500 ? 'error' : 'unavailable'); return; }
   const body = await response.json(); setData({ ...data, ...body.data }); setState('saved');
  } catch { setState('error'); } finally { setBusy(false); }
 }
 return React.createElement(React.Fragment, null, <main><header><strong>UstaDesk</strong><select aria-label="Language" value={locale} onChange={event => setLocale(event.target.value)}>{Object.keys(approvalMessages).map(lang => <option key={lang}>{lang}</option>)}</select></header><h1>{t.title}</h1><p>{t.notice}</p>
 <p role="status" aria-live="polite">{t[state] || messages[locale][state]}</p>
 {state === 'error' && !data && <button onClick={() => window.location.reload()}>{messages[locale].retry}</button>}
 {data && !['unavailable', 'limited'].includes(state) && <section><h2>v{data.version}</h2><p>{formatDateTime(data.expiresAt, locale)}</p><strong>{money(data.estimate.totalMinor, locale)}</strong><ul>{data.estimate.items.map((item, index) => <li key={index}>{item.description} × {item.quantity}: {money(item.totalMinor, locale)}</li>)}</ul><p>{data.estimate.risk}</p>
 {state === 'saved' ? <p>{t[data.decision]} · {formatDateTime(data.decidedAt, locale)}</p> : <form onSubmit={submit}><fieldset disabled={busy}><label>{t.title}<select value={decision} onChange={event => { setDecision(event.target.value); setConfirmed(false); }}>{['APPROVE', 'REJECT', 'CLARIFICATION'].map(action => <option key={action} value={action}>{t[action]}</option>)}</select></label><label>{t.comment}<textarea maxLength={2000} value={comment} onChange={event => { setComment(event.target.value); setConfirmed(false); }} /></label><label><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />{t.confirm}</label><button disabled={!confirmed}>{t.send}</button></fieldset></form>}
 </section>}</main>);
}
