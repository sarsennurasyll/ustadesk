import { TextInput, View } from 'react-native';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Button, Label, useUI } from '../ui/kit.jsx';
export function AuthForm({ schema, fields, onSubmit, submit = 'submit' }) {
 const { t, colors } = useUI();
 const { control, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm({ resolver: zodResolver(schema), defaultValues: Object.fromEntries(fields.map(name => [name, ''])) });
 return <View style={{ gap: 12 }}>
  {fields.map(name => <Controller key={name} name={name} control={control} render={({ field: { onChange, onBlur, value } }) => <View>
   <Label>{t(name === 'password' ? 'passwordLabel' : name)}</Label>
   <TextInput accessibilityLabel={t(name === 'password' ? 'passwordLabel' : name)} value={value} onChangeText={onChange} onBlur={onBlur} editable={!isSubmitting} secureTextEntry={['password', 'token'].includes(name)} autoCapitalize="none" autoCorrect={false} keyboardType={name === 'email' ? 'email-address' : 'default'} style={{ color: colors.text, borderColor: colors.border, borderWidth: 1, padding: 12, minHeight: 48, borderRadius: 8 }} />
   {errors[name] && <Label>{t('invalidInput')}</Label>}
  </View>} />)}
  {errors.root && <Label>{t('authError')}</Label>}
  <Button disabled={isSubmitting} onPress={handleSubmit(async value => { try { await onSubmit(value); } catch { setError('root', { message: 'failed' }); } })}>{t(isSubmitting ? 'loading' : submit)}</Button>
 </View>;
}
