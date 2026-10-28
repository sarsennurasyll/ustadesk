const { withAndroidManifest } = require('expo/config-plugins');
// Package visibility only: does not add incoming intents or send messages.
module.exports = config => withAndroidManifest(config, config => {
 const manifest = config.modResults.manifest;
 const queries = manifest.queries || (manifest.queries = []);
 const present = queries.some(query => query.intent?.some(intent => intent.action?.some(action => action.$?.['android:name'] === 'android.intent.action.VIEW') && intent.data?.some(data => data.$?.['android:scheme'] === 'whatsapp')));
 if (!present) queries.push({ intent: [{ action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }], data: [{ $: { 'android:scheme': 'whatsapp' } }] }] });
 return config;
});
