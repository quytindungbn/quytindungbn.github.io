// Thư viện Supabase tải từ CDN: nguồn chính esm.sh (qua importmap); chậm hoặc lỗi thì tự thử thêm nguồn dự phòng jsDelivr,
// lấy nguồn nào xong trước. Cả hai đều hỏng thì app vẫn mở và báo "Tải lại" thay vì đứng ở "Đang tải ứng dụng..." (docs mục 10.191).
const LIB_SOURCES = ['@supabase/supabase-js', 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm'];
const LIB_FALLBACK_AFTER_MS = 6000;
const LIB_GIVE_UP_MS = 20000;
function loadSupabaseLib() {
  return new Promise((resolve) => {
    const timers = [];
    let next = 0;
    let failed = 0;
    let done = false;
    const finish = (lib) => { if (done) return; done = true; timers.forEach(clearTimeout); resolve(lib); };
    const start = () => {
      if (done || next >= LIB_SOURCES.length) return;
      const src = LIB_SOURCES[next++];
      if (next < LIB_SOURCES.length) timers.push(setTimeout(start, LIB_FALLBACK_AFTER_MS));
      import(src).then((mod) => {
        if (mod && typeof mod.createClient === 'function') finish(mod);
        else throw new Error('thiếu createClient');
      }).catch(() => {
        failed += 1;
        if (failed >= LIB_SOURCES.length) finish(null);
        else start();
      });
    };
    timers.push(setTimeout(() => finish(null), LIB_GIVE_UP_MS));
    start();
  });
}
const supabaseLib = await loadSupabaseLib();
export const supabaseLibReady = !!supabaseLib;
const createClient = (...args) => {
  if (!supabaseLib) throw new Error('Chưa tải được thư viện kết nối máy chủ. Kiểm tra mạng rồi bấm Tải lại.');
  return supabaseLib.createClient(...args);
};

export const SUPABASE_URL = 'https://amwiyxhawueqlmnzkdls.supabase.co';
export const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFtd2l5eGhhd3VlcWxtbnprZGxzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODcxNjgzODIsImV4cCI6MjEwMjc0NDM4Mn0.KlTd_BbDjH3ZPipXE76qshgXkusZzW8YfhoSDN_w8oE';

export const API_FN_URL = 'https://amwiyxhawueqlmnzkdls.supabase.co/functions/v1/create-account';

export function getSupabaseClient(jwt) {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: jwt ? { headers: { Authorization: `Bearer ${jwt}` } } : {},
  });
}

async function callApi(authToken, payload) {
  try {
    const res = await fetch(API_FN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${authToken || SUPABASE_ANON_KEY}` },
      body: JSON.stringify(payload),
    });
    return await res.json();
  } catch (e) {
    return { ok: false, reason: 'Không kết nối được máy chủ, kiểm tra lại mạng và thử lại.' };
  }
}

export async function callLoginFunction({ role, identifier, password }) {
  return callApi(null, { type: 'login', role, identifier, password });
}

export async function callForgotPasswordFunction({ cccd, phone }) {
  return callApi(null, { type: 'forgot-password', cccd, phone });
}

export async function callCreateAccountFunction(adminJwt, payload) {
  return callApi(adminJwt, payload);
}

export async function callImportDataFunction(adminJwt, payload) {
  return callApi(adminJwt, { type: 'import', ...payload });
}
