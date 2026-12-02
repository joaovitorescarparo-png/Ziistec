import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';

/*
  team-invite-email preparada para Production (sem publicar): no projeto de Production só os domínios de
  Production valem como origem e como destino do link do convite. O mesmo código em Staging/local continua
  aceitando previews e localhost. Chaves modernas (SUPABASE_PUBLISHABLE_KEYS / SUPABASE_SECRET_KEYS) primeiro.
*/

const PROD = 'https://diztevlpbcfqleizswxr.supabase.co';
const PUB = 'sb_publishable_teste_publico';
const SECRET = 'sb_secret_teste_servidor';
const USER = '20000000-0000-4000-8000-000000000001';
const INVITE = { id: '11111111-1111-4111-8111-111111111111', company_id: '22222222-2222-4222-8222-222222222222', email: 'ana@example.test', name: 'Ana', role: 'technician', accepted_at: null, expires_at: null };

function cenario(env) {
  const log = { clients: [], mail: [] };
  const userClient = {
    auth: { getUser: async () => ({ data: { user: { id: USER } }, error: null }) },
    from(table) {
      const answer = () => ({ error: null, data: table === 'company_invites' ? INVITE : table === 'company_members' ? { id: 'm' } : { name: 'Empresa', trade_name: '' } });
      const q = { select: () => q, eq: () => q, maybeSingle: async () => answer(), single: async () => answer() };
      return q;
    },
    rpc: async () => ({ data: { allowed: true }, error: null }),
  };
  const adminClient = { auth: { admin: { inviteUserByEmail: async (email, options) => { log.mail.push({ email, redirectTo: options.redirectTo }); return { error: null }; } } } };
  const source = readFileSync('supabase/functions/team-invite-email/index.ts', 'utf8').replace(/\r\n/g, '\n').replace(/^import .*;\n/m, '');
  let handler;
  runInNewContext(transformSync(source, { loader: 'ts' }).code, {
    URL, Response, Deno: { serve: (fn) => { handler = fn; }, env: { get: (name) => env[name] } },
    createClient: (_url, key) => { log.clients.push(key); return key === SECRET || key === 'service-legado' ? adminClient : userClient; },
  });
  const enviar = (origin, redirect) => handler(new Request('https://edge.example', { method: 'POST',
    headers: { Origin: origin, Authorization: 'Bearer sessao', 'Content-Type': 'application/json' },
    body: JSON.stringify({ invite_id: INVITE.id, redirect_to: redirect }) }));
  return { enviar, log };
}
const MODERNAS = { SUPABASE_URL: PROD, SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: PUB }), SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET }) };
const STAGING = 'https://ziistec-git-hardening-v2-staging-js-connect.vercel.app';

test('Production: preview, Staging e localhost são recusados antes de qualquer acesso ao banco', async () => {
  for (const [origin, redirect, status, erro] of [
    [STAGING, `${STAGING}/`, 403, 'origin_not_allowed'],
    ['http://localhost:5173', 'http://localhost:5173/', 403, 'origin_not_allowed'],
    ['https://ziistec.com', `${STAGING}/`, 400, 'invalid_redirect'],
    ['https://ziistec.com', 'http://127.0.0.1:5173/', 400, 'invalid_redirect'],
  ]) {
    const { enviar, log } = cenario(MODERNAS);
    const r = await enviar(origin, redirect);
    assert.equal(r.status, status, `${origin} → ${redirect}`);
    assert.equal((await r.json()).error, erro);
    assert.deepEqual(log.clients, [], 'nenhum cliente Supabase criado');
    assert.equal(log.mail.length, 0);
  }
});

test('Production: domínio de Production envia o convite com o link de Production e as chaves modernas', async () => {
  for (const host of ['https://ziistec.com', 'https://www.ziistec.com', 'https://ziistec.vercel.app']) {
    const { enviar, log } = cenario(MODERNAS);
    const r = await enviar(host, `${host}/`);
    assert.equal(r.status, 200, host);
    assert.deepEqual(await r.json(), { ok: true, sent: true, reason: 'invite_email_sent' });
    assert.deepEqual(log.clients, [PUB, SECRET], 'publishable para o usuário; secret só depois da reserva no banco');
    assert.deepEqual(log.mail, [{ email: 'ana@example.test', redirectTo: `${host}/` }]);
  }
});

test('fora de Production o comportamento continua: Staging aceito; chaves legadas como alternativa', async () => {
  const { enviar, log } = cenario({ SUPABASE_URL: 'https://xadoktssibuuebzzjrhv.supabase.co', SUPABASE_ANON_KEY: 'anon-legado', SUPABASE_SERVICE_ROLE_KEY: 'service-legado' });
  const r = await enviar(STAGING, `${STAGING}/`);
  assert.equal(r.status, 200);
  assert.deepEqual(log.clients, ['anon-legado', 'service-legado']);
});

test('chave com formato errado não é usada: sem chave válida a função recusa (500) sem criar cliente', async () => {
  const { enviar, log } = cenario({ SUPABASE_URL: PROD, SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: 'sb_secret_errada' }), SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET }) });
  const r = await enviar('https://ziistec.com', 'https://ziistec.com/');
  assert.equal(r.status, 500);
  assert.equal((await r.json()).error, 'server_not_configured');
  assert.deepEqual(log.clients, []);
});
