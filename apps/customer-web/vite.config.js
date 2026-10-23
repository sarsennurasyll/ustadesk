import { defineConfig } from 'vite';
const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
const proxy = { '/api': 'http://127.0.0.1:3000' };
export default defineConfig({ server: { headers, proxy }, preview: { headers, proxy } });
