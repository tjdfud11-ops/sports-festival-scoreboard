// Vercel 빌드 단계에서 환경변수로 public/config.js 를 다시 씁니다.
// 사용 환경변수:
//   SUPABASE_URL (또는 VITE_SUPABASE_URL)
//   SUPABASE_ANON_KEY (또는 VITE_SUPABASE_ANON_KEY)
//   DATA_MODE (선택: 'supabase' | 'local' | 'demo' | 'auto' — 기본은 자동)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
const key = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
const dataMode = (process.env.DATA_MODE || (url && key ? 'supabase' : 'auto')).trim();

const content = `// 자동 생성됨 (scripts/inject-config.mjs) — ${new Date().toISOString()}\n` +
  `window.APP_CONFIG = ${JSON.stringify({ dataMode, supabaseUrl: url, supabaseAnonKey: key }, null, 2)};\n`;

fs.writeFileSync(path.join(root, 'public', 'config.js'), content, 'utf8');
console.log(`[inject-config] dataMode=${dataMode} supabaseUrl=${url ? url : '(없음)'}`);
