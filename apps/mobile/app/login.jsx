import { useState } from 'react';
import { loginSchema, registerSchema, recoverySchema, resetPasswordSchema, invitationAcceptSchema } from '@ustadesk/shared';
import { api } from '../src/api/client.js';
import { session, useSession } from '../src/auth/runtime.js';
import { AuthForm } from '../src/auth/form.jsx';
import { usePreferences, localeLabels } from '../src/preferences.js';
import { Button, Label, PreferencesFeedback, Screen, useUI } from '../src/ui/kit.jsx';
const modes = {
 login: [loginSchema, ['email', 'password']], register: [registerSchema, ['name', 'organizationName', 'email', 'password']],
 recovery: [recoverySchema, ['email']], reset: [resetPasswordSchema, ['token', 'password']],
 accept: [invitationAcceptSchema, ['token', 'name', 'password']],
};
export default function Login() {
 const [mode, setMode] = useState('login');
 const [done, setDone] = useState(false);
 const { t } = useUI();
 const { notice } = useSession();
 const { locale, theme, setLocale, setTheme } = usePreferences();
 const [schema, fields] = modes[mode];
 return <Screen safeArea keyboardAvoiding scrollKey={mode}><Label testID="auth-title" accessibilityRole="header">UstaDesk</Label><PreferencesFeedback /><Label>{t(mode)}</Label>
  {notice && <Label>{t(notice)}</Label>}
  <AuthForm key={mode} schema={schema} fields={fields} onSubmit={async input => {
   setDone(false);
   if (['login', 'register'].includes(mode)) await session.login(mode, input);
   else { await api.post('/api/v1/' + ({ recovery: 'auth/forgot-password', reset: 'auth/reset-password', accept: 'invitations/accept' })[mode], input); setDone(true); }
  }} />
  {done && <Label>{t('requestAccepted')}</Label>}
  {Object.keys(modes).filter(value => value !== mode).map(value => <Button key={value} onPress={() => { setDone(false); setMode(value); }}>{t(value)}</Button>)}
  <Label>{t('language')}</Label>
  {['ru', 'kk', 'en'].map(value => <Button key={value} selected={locale === value} onPress={() => setLocale(value)}>{localeLabels[value]}</Button>)}
  <Label>{t('theme')}</Label>
  {['system', 'light', 'dark'].map(value => <Button key={value} selected={theme === value} onPress={() => setTheme(value)}>{t(value)}</Button>)}
 </Screen>;
}
