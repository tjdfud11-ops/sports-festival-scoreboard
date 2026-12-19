// 배포 환경 설정
// · dataMode: 'auto' | 'local' | 'supabase' | 'demo'
//   - auto (기본): Supabase 주소·키가 있으면 supabase, /api/state(JSON)가 응답하면 local, 그 외에는 체험용 demo
//   - Vercel 배포 시 scripts/inject-config.mjs 가 환경변수로 이 파일을 다시 씁니다.
window.APP_CONFIG = {
  dataMode: 'auto',
  supabaseUrl: '',
  supabaseAnonKey: ''
};
