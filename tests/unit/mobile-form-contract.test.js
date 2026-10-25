import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { registerSchema, loginSchema, customerCreateSchema, deviceCreateSchema } from '@ustadesk/shared';

// Resolve the same workspace dependencies used by the mobile forms. This runs
// RHF's real controller/resolver, but does not claim native component execution.
const mobile = createRequire(new URL('../../apps/mobile/package.json', import.meta.url));
const { createFormControl } = mobile('react-hook-form');
const { zodResolver } = mobile('@hookform/resolvers/zod');

it('renders workspace mobile hooks with the root React renderer without a second React instance', () => {
 const mobileReact = mobile('react');
 const { useForm } = mobile('react-hook-form');
 function Consumer() {
  const [label] = mobileReact.useState('Synthetic shared renderer');
  const control = useForm({ defaultValues: { email: 'synthetic@example.test' } });
  return createElement('span', null, label + ':' + control.getValues('email'));
 }
 expect(renderToStaticMarkup(createElement(Consumer))).toBe('<span>Synthetic shared renderer:synthetic@example.test</span>');
});
function form(schema, values) {
 const control = createFormControl({ defaultValues: values, resolver: zodResolver(schema) });
 Object.keys(values).forEach(name => control.register(name));
 return { control, async submit() {
  let data, errors;
  await control.handleSubmit(value => { data = value; }, value => { errors = value; })();
  return { data, errors };
 } };
}

it('resolves AJV 8 for the mobile resolver while preserving ESLint AJV 6', () => {
 const resolver = createRequire(mobile.resolve('@hookform/resolvers/zod'));
 const eslint = createRequire(import.meta.resolve('eslint'));
 expect(resolver('ajv/package.json').version.split('.')[0]).toBe('8');
 expect(eslint('ajv/package.json').version.split('.')[0]).toBe('6');
});

it('submits registration through RHF/Zod with normalized values and the existing contract', async () => {
 const values = { name: ' Synthetic owner ', organizationName: ' Synthetic workshop ', email: ' OWNER@EXAMPLE.TEST ', password: 'placeholder-form-password' };
 const result = await form(registerSchema, values).submit();
 expect(result.errors).toBeUndefined();
 expect(result.data).toEqual({ ...values, name: 'Synthetic owner', organizationName: 'Synthetic workshop', email: 'owner@example.test' });
 expect(result.data).not.toHaveProperty('role');
 expect(values.email).toBe(' OWNER@EXAMPLE.TEST ');
});

it('blocks invalid login submission and clears errors after correcting the fields', async () => {
 const f = form(loginSchema, { email: 'invalid', password: 'short' });
 const failed = await f.submit();
 expect(failed.data).toBeUndefined();
 expect(failed.errors.email.message).toEqual(expect.any(String));
 expect(failed.errors.password.message).toEqual(expect.any(String));
 f.control.setValue('email', 'synthetic@example.test');
 f.control.setValue('password', 'placeholder-form-password');
 const corrected = await f.submit();
 expect(corrected.errors).toBeUndefined();
 expect(corrected.data.email).toBe('synthetic@example.test');
});

it('validates customer phone normalization and rejects an invalid contact before submit', async () => {
 const f = form(customerCreateSchema, { name: ' Synthetic customer ', phone: '+44 20 1234 5678' });
 const valid = await f.submit();
 expect(valid.errors).toBeUndefined();
 expect(valid.data.name).toBe('Synthetic customer');
 expect(valid.data.phone).toBe('+442012345678');
 f.control.setValue('phone', 'invalid');
 const failed = await f.submit();
 expect(failed.data).toBeUndefined();
 expect(failed.errors.phone.message).toEqual(expect.any(String));
});

it('enforces the device customer UUID contract through the same resolver', async () => {
 const f = form(deviceCreateSchema, { customerId: 'invalid', type: 'Phone', manufacturer: 'Synthetic', model: 'Test' });
 const invalid = await f.submit();
 expect(invalid.data).toBeUndefined();
 expect(invalid.errors.customerId.message).toEqual(expect.any(String));
 const id = randomUUID(); f.control.setValue('customerId', id);
 const valid = await f.submit();
 expect(valid.errors).toBeUndefined();
 expect(valid.data.customerId).toBe(id);
 expect(valid.data.model).toBe('Test');
});
