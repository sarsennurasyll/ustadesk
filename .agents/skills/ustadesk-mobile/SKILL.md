---
name: ustadesk-mobile
description: "Implement or debug UstaDesk React Native Expo screens, routing, forms, auth bootstrap and reconnect behavior in JavaScript/JSX. Does not cover EAS deployment or the Vite customer portal."
---

Inspect the installed Expo/React Native versions and adjacent screen conventions before choosing SDK APIs. Keep app/ for routes and layouts; reuse the existing API client, Query configuration, UI kit, theme and ru/kk/en dictionaries.
Use TanStack Query for server data and Zustand only for local UI/session coordination. Include organization and filter identity in cache keys; cancel/invalidate old tenant data when the active organization changes. Consume real Express responses; a loading placeholder must not impersonate backend success.
Gate routing on SecureStore auth hydration. Refresh concurrent requests through one refresh operation; revoke/logout clears protected state. SecureStore holds tokens, not logs or EXPO_PUBLIC_ values. Device localhost and simulator API addresses differ: reuse the documented URL configuration.
Separate initial loading, empty result, paused/offline state and refresh failure with cached content. A failed mutation preserves the draft; disable duplicate submissions, retry with the same domain idempotency key when appropriate, and invalidate only affected queries after confirmed success.
Use RHF/shared Zod validation and accessible controls; preserve both themes and all locales. Verify the changed behavior and run the existing Expo export gate. Report native-device limitations honestly; do not invoke EAS or external feedback/upload helpers.
