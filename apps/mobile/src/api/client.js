import { createApiClient, fetchHealth as fetchSharedHealth } from "@ustadesk/shared/client";
export { apiBaseUrl, createApiClient } from "@ustadesk/shared/client";
export const api = createApiClient(process.env.EXPO_PUBLIC_API_URL);
export function fetchHealth(client = api) { return fetchSharedHealth(client); }
