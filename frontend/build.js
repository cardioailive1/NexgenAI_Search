// Copies src/ to dist/ and records where the API lives. No dependencies.
import { cpSync, rmSync, writeFileSync } from 'node:fs';
let api = (process.env.API_URL || (process.env.API_HOST ? `https://${process.env.API_HOST}` : '')).trim().replace(/\/+$/, '');
if (process.env.REQUIRE_API === 'true' && !/^https:\/\//.test(api)) { console.error('Set API_URL to the address of the API service, for example https://nexgenai-search-api.onrender.com'); process.exit(1); }
const at = (p) => new URL(p, import.meta.url);
rmSync(at('dist'), { recursive: true, force: true }); cpSync(at('src'), at('dist'), { recursive: true });
writeFileSync(at('dist/config.js'), `window.API_URL=${JSON.stringify(api)};\n`);
console.log(`Built. API: ${api || 'same address as the site'}`);
