// Chạy THẬT supabase/functions/create-account/index.ts trong Node với cơ sở dữ liệu giả (cùng kiểu với reminderSim.mjs).
import * as nodeModule from 'node:module';
import { createHmac } from 'node:crypto';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Query } from './reminderSim.mjs';

export const canStrip = typeof nodeModule.stripTypeScriptTypes === 'function';
export const ACCOUNT_FN_PATH = new URL('../../supabase/functions/create-account/index.ts', import.meta.url);

let loadCounter = 0;
const tmpRoot = () => (tmpRoot.dir ||= mkdtempSync(join(tmpdir(), 'account-sim-')));
const b64u = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

export async function createAccountSim({ source, env = {} } = {}) {
  if (!canStrip) throw new Error('Cần Node có module.stripTypeScriptTypes (22.13 trở lên)');
  const src = source ?? readFileSync(ACCOUNT_FN_PATH, 'utf8');
  const realDeno = globalThis.Deno;
  const secret = 'bi-mat-jwt';
  let seq = 0;
  const sim = {
    queryLog: [],
    failure: null,
    maxRows: 1000,
    env: { SUPABASE_URL: 'http://db.test', SUPABASE_SERVICE_ROLE_KEY: 'srk', CUSTOM_JWT_SECRET: secret, PASSWORD_PBKDF2_ITERATIONS: '1000', ...env },
    tables: {
      admins: [
        { id: 'a_super', username: 'chuquy', name: 'Chủ quỹ', role: 'super', allowed_thon: [], allowed_xom: [], salt: 's', hash: 'h' },
        { id: 'a_staff', username: 'nv1', name: 'Nhân viên', role: 'staff', allowed_thon: ['Thôn 1'], allowed_xom: [], salt: 's', hash: 'h' },
      ],
      orgs: [{ id: 'org1', short_name: 'Quỹ thử', rate_auto_adjust: true, rate_default_months: 6, rate_apply_from: null }],
      customers: [], contracts: [], interest_rate_table: [], import_history: [], activity_log: [],
      zalo_auto_send_list: [], zalo_customers: [], zalo_send_log: [], notification_log: [], monthly_snapshots: [], customer_notes: [], customer_note_log: [],
    },
    defaults() { return { created_at: new Date().toISOString() }; },
    handler: null,
  };

  globalThis.__accountSim = {
    createClient: () => ({ from: (t) => new Query(sim, t), rpc: async (name, args) => (sim.rpc ? sim.rpc(name, args) : { data: null, error: { message: `rpc ${name} chưa giả lập` } }) }),
    webpush: { setVapidDetails() {}, async sendNotification() { return { statusCode: 201 }; } },
  };
  globalThis.Deno = { env: { get: (k) => sim.env[k] }, serve: (fn) => { sim.handler = fn; } };

  let code = nodeModule.stripTypeScriptTypes(src);
  code = code
    .replace(/^import \{ createClient \} from 'npm:@supabase\/supabase-js@2';$/m, 'const { createClient } = globalThis.__accountSim;')
    .replace(/^import webpush from 'npm:web-push@3.6.7';$/m, 'const webpush = globalThis.__accountSim.webpush;');
  const file = join(tmpRoot(), `fn-${++loadCounter}.mjs`);
  writeFileSync(file, code);
  await import(`${pathToFileURL(file).href}?v=${loadCounter}`);
  if (!sim.handler) throw new Error('Hàm không đăng ký Deno.serve');

  sim.token = (adminId = 'a_super', claims = {}) => {
    const head = b64u({ alg: 'HS256', typ: 'JWT' });
    const body = b64u({ app_role: 'admin', row_id: adminId, exp: Math.floor(Date.now() / 1000) + 3600, ...claims });
    return `${head}.${body}.${createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url')}`;
  };
  sim.call = async (payload, adminId = 'a_super', extraHeaders = {}, claims = {}) => {
    const realError = console.error;
    const errors = [];
    console.error = (...a) => { errors.push(a.map(String).join(' ')); };
    try {
      const res = await sim.handler(new Request('https://p.supabase.co/functions/v1/create-account', {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(adminId === null ? {} : { Authorization: `Bearer ${sim.token(adminId, claims)}` }), ...extraHeaders }, body: JSON.stringify(payload),
      }));
      return { status: res.status, body: await res.json(), errors };
    } finally { console.error = realError; }
  };
  sim.teardown = () => {
    if (realDeno === undefined) delete globalThis.Deno; else globalThis.Deno = realDeno;
    delete globalThis.__accountSim;
  };
  sim.addContract = (ct) => {
    const row = {
      principal: 100e6, balance: 100e6, interest_rate: 6.6, due_date: '2028-05-22', installment_schedule: null, has_collateral: false, collateral_type: null,
      collateral_value: 0, loan_term: null, loan_purpose: null, heir_name: null, agreement_code: null, interest_paid_until: '2026-10-22',
      rate_initial: null, rate_overrides: [], rate_adjust_months: null, rate_adjust_off: false, rate_fixed_months: null, ...ct,
    };
    sim.tables.contracts.push(row);
    return row;
  };
  sim.addCustomer = (c) => { const row = { phone: '', address: '', thon: 'Thôn 1', xom: 'Xóm 1', xa: '', tinh: '', co_people: null, salt: 's', hash: 'h', ...c }; sim.tables.customers.push(row); return row; };
  sim.seq = () => ++seq;
  return sim;
}
