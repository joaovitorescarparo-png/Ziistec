// Jornada comercial dos primeiros clientes contra o Supabase local REAL (GoTrue + PostgREST + RLS + triggers):
// administrador (MFA) convida → cliente cria conta → cria a empresa → configura, cadastra cliente, orçamento,
// PDF e OS → convida técnico → cobrança manual (trial vencido, renovação, suspensão, reativação, plano/valor).
// Personas: administrador, proprietário novo, proprietário B, técnico, usuário sem empresa, convites inválidos.
// Os dados são criados e apagados por este teste. Nenhuma chave de serviço: só sessões de usuário.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

const DB_URL = process.env.DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const LOCAL = process.env.ZT_TEST_SUPABASE_URL || 'http://127.0.0.1:54321';
const PUBLISHABLE = process.env.ZT_TEST_PUBLISHABLE_KEY || 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';
const ANON = process.env.ZT_TEST_ANON_KEY
  || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const JWT_SECRET = process.env.ZT_TEST_JWT_SECRET || 'super-secret-jwt-token-with-at-least-32-characters-long';

const ADMIN = 'c0e00000-0000-4000-8000-0000000000a1';
const DONO_B = 'c0e00000-0000-4000-8000-0000000000b1';
const EMP_B = 'c0e00000-0000-4000-8000-00000000000b';
const SENHA = 'senha-comercial-123';
const EMAIL = {
  admin: 'admin.plataforma@exemplo.invalid', donoB: 'dono.b@exemplo.invalid', novo: 'novo.dono@exemplo.invalid',
  tecnico: 'tecnico.novo@exemplo.invalid', semConvite: 'sem.convite@exemplo.invalid', expirado: 'convite.expirado@exemplo.invalid',
  revogado: 'convite.revogado@exemplo.invalid', tecnicoExpirado: 'tecnico.expirado@exemplo.invalid',
};
const EMAILS = Object.values(EMAIL);

const sql = (texto) => execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-At', DB_URL, '-c', texto], { encoding: 'utf8' }).trim();
const lista = (xs) => xs.map((x) => `'${x}'`).join(',');

const limpar = () => sql(`
  set session_replication_role = replica;
  create temp table zt_co_users as select id from auth.users where lower(email) in (${lista(EMAILS)});
  create temp table zt_co_companies as select company_id as id from public.company_members where user_id in (select id from zt_co_users)
    union select '${EMP_B}'::uuid;
  delete from public.document_usage_events where company_id in (select id from zt_co_companies);
  delete from public.platform_audit_logs where company_id in (select id from zt_co_companies) or actor_id in (select id from zt_co_users);
  delete from public.work_order_items where work_order_id in (select id from public.work_orders where company_id in (select id from zt_co_companies));
  delete from public.work_orders where company_id in (select id from zt_co_companies);
  delete from public.quote_items where company_id in (select id from zt_co_companies);
  delete from public.quotes where company_id in (select id from zt_co_companies);
  delete from public.clients where company_id in (select id from zt_co_companies);
  delete from public.company_invites where company_id in (select id from zt_co_companies) or lower(email) in (${lista(EMAILS)});
  delete from public.beta_invites where lower(email) in (${lista(EMAILS)});
  delete from public.company_members where company_id in (select id from zt_co_companies);
  delete from public.subscriptions where company_id in (select id from zt_co_companies);
  delete from storage.objects where bucket_id='zt-branding' and split_part(name,'/',1) in (select id::text from zt_co_companies);
  delete from public.companies where id in (select id from zt_co_companies);
  delete from public.profiles where id in (select id from zt_co_users);
  delete from auth.one_time_tokens where user_id in (select id from zt_co_users);
  delete from auth.refresh_tokens where user_id in (select id::text from zt_co_users);
  delete from auth.sessions where user_id in (select id from zt_co_users);
  delete from auth.identities where user_id in (select id from zt_co_users);
  delete from auth.users where id in (select id from zt_co_users);
  set session_replication_role = origin;`);

before(() => {
  limpar();
  const usuario = (id, email, nome) => `
    insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,
      confirmation_token,recovery_token,email_change_token_new,email_change,email_change_token_current,phone_change,phone_change_token,reauthentication_token)
      values ('00000000-0000-0000-0000-000000000000','${id}','authenticated','authenticated','${email}',crypt('${SENHA}',gen_salt('bf')),now(),
        '{"provider":"email","providers":["email"]}','{}',now(),now(),'','','','','','','','');
    insert into auth.identities(id,user_id,provider_id,identity_data,provider,created_at,updated_at)
      values (gen_random_uuid(),'${id}','${id}',jsonb_build_object('sub','${id}','email','${email}','email_verified',true),'email',now(),now());
    insert into public.profiles(id,full_name,email) values ('${id}','${nome}','${email}');`;
  sql(`
    set session_replication_role = replica;
    ${usuario(ADMIN, EMAIL.admin, 'Admin Plataforma')}
    ${usuario(DONO_B, EMAIL.donoB, 'Dono B')}
    update public.profiles set is_platform_admin = true where id = '${ADMIN}';
    insert into public.companies(id,name,has_team,owner_name) values ('${EMP_B}','Empresa B Existente',false,'Dono B');
    insert into public.subscriptions(company_id,status,current_period_start,current_period_end) values ('${EMP_B}','active',current_date,current_date+30);
    insert into public.company_members(company_id,user_id,role,status) values ('${EMP_B}','${DONO_B}','owner','active');
    insert into public.clients(company_id,name,phone) values ('${EMP_B}','Cliente secreto da B','11 9999-0000');
    set session_replication_role = origin;`);
});
after(() => limpar());

// Cliente do app com sessão própria (cada pessoa num aparelho).
const memoria = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
const app = () => createClient(LOCAL, PUBLISHABLE, { auth: { storage: memoria(), persistSession: true, autoRefreshToken: false, detectSessionInUrl: false } });
const entrar = async (email) => { const sb = app(); const { data, error } = await sb.auth.signInWithPassword({ email, password: SENHA }); assert.equal(error, null, email); return { sb, user: data.user, token: data.session.access_token }; };
const cadastrar = async (email, flow = 'owner_signup') => {
  const sb = app();
  const { data, error } = await sb.auth.signUp({ email, password: SENHA, options: { data: { full_name: email.split('@')[0], ziistec_account_flow: flow } } });
  assert.equal(error, null, email);
  // Local: confirmação automática (mailer_autoconfirm). Em Production a pessoa confirma pelo link do e-mail (precisa de SMTP próprio).
  assert.ok(data.session, 'conta confirmada e sessão aberta');
  return { sb, user: data.user, token: data.session.access_token };
};
// Administrador da plataforma com MFA concluído (aal2): token assinado com o segredo JWT do Supabase LOCAL.
const tokenAdmin = (aal) => {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const p = b64({ sub: ADMIN, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600, aal, session_id: crypto.randomUUID() });
  return `${h}.${p}.${crypto.createHmac('sha256', JWT_SECRET).update(`${h}.${p}`).digest('base64url')}`;
};
const admin = (aal = 'aal2') => createClient(LOCAL, PUBLISHABLE, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${tokenAdmin(aal)}` } } });

const estado = {};

test('administrador com MFA gera o convite; sem MFA, outro proprietário e anônimo não geram', async () => {
  assert.equal((await admin('aal1').rpc('zt_platform_create_beta_invite', { p_email: EMAIL.novo, p_valid_days: 7 })).error?.code, '42501');
  const donoB = await entrar(EMAIL.donoB);
  assert.equal((await donoB.sb.rpc('zt_platform_create_beta_invite', { p_email: EMAIL.novo, p_valid_days: 7 })).error?.code, '42501');
  assert.ok((await app().rpc('zt_platform_create_beta_invite', { p_email: EMAIL.novo, p_valid_days: 7 })).error, 'anônimo');
  const { data, error } = await admin().rpc('zt_platform_create_beta_invite', { p_email: `  ${EMAIL.novo.toUpperCase()} `, p_valid_days: 7 });
  assert.equal(error, null);
  assert.equal(data.created, true);
  assert.equal(data.email, EMAIL.novo, 'e-mail normalizado');
  assert.equal(sql(`select status from public.beta_invites where email='${EMAIL.novo}'`), 'pending');
});

test('convidado cria a conta, vê o convite, cria a empresa (trial) e o convite vira usado; não cria uma segunda', async () => {
  const novo = await cadastrar(EMAIL.novo);
  assert.equal((await novo.sb.rpc('zt_beta_invite_status')).data?.invited, true);
  const { data: empresaId, error } = await novo.sb.rpc('zt_create_company', { p_name: 'Gelo Bom Climatização', p_activity: 'Climatização', p_has_team: true, p_owner_name: 'Novo Dono', p_phone: '11 4000-1234' });
  assert.equal(error, null);
  estado.empresa = typeof empresaId === 'string' ? empresaId : empresaId?.id || empresaId?.company_id;
  assert.match(String(estado.empresa), /^[0-9a-f-]{36}$/);
  estado.novo = novo;
  assert.equal(sql(`select role||'/'||status from public.company_members where company_id='${estado.empresa}' and user_id='${novo.user.id}'`), 'owner/active');
  assert.equal(sql(`select status from public.subscriptions where company_id='${estado.empresa}'`), 'trial');
  assert.equal(sql(`select status||'|'||(used_by='${novo.user.id}')::text||'|'||(company_id='${estado.empresa}')::text from public.beta_invites where email='${EMAIL.novo}'`), 'used|true|true');
  // Retry (duplo clique, rede instável): devolve a MESMA empresa, sem nova empresa, novo trial nem novo convite.
  const segunda = await novo.sb.rpc('zt_create_company', { p_name: 'Segunda Empresa', p_activity: 'x', p_has_team: false, p_owner_name: 'x', p_phone: '' });
  assert.equal(segunda.error, null);
  assert.equal(segunda.data, estado.empresa, 'retry idempotente');
  assert.equal(sql(`select count(*) from public.company_members where user_id='${novo.user.id}'`), '1', 'convite de uso único: uma empresa só');
  assert.equal(sql(`select count(*) from public.companies where name='Segunda Empresa'`), '0');
});

test('sem convite, com convite expirado ou revogado: ninguém cria empresa', async () => {
  const semConvite = await cadastrar(EMAIL.semConvite);
  assert.equal((await semConvite.sb.rpc('zt_beta_invite_status')).data?.invited, false);
  assert.ok((await semConvite.sb.rpc('zt_create_company', { p_name: 'Intrusa', p_activity: 'x', p_has_team: false, p_owner_name: 'x', p_phone: '' })).error);

  assert.equal((await admin().rpc('zt_platform_create_beta_invite', { p_email: EMAIL.expirado, p_valid_days: 1 })).error, null);
  sql(`update public.beta_invites set created_at = now() - interval '2 days', expires_at = now() - interval '1 minute' where email='${EMAIL.expirado}'`);
  const expirado = await cadastrar(EMAIL.expirado);
  assert.ok((await expirado.sb.rpc('zt_create_company', { p_name: 'Atrasada', p_activity: 'x', p_has_team: false, p_owner_name: 'x', p_phone: '' })).error, 'convite expirado');

  const criado = await admin().rpc('zt_platform_create_beta_invite', { p_email: EMAIL.revogado, p_valid_days: 7 });
  const id = sql(`select id from public.beta_invites where email='${EMAIL.revogado}' and status='pending'`);
  assert.equal(criado.error, null);
  assert.equal((await admin().rpc('zt_platform_revoke_beta_invite', { p_invite: id })).error, null);
  const revogado = await cadastrar(EMAIL.revogado);
  assert.ok((await revogado.sb.rpc('zt_create_company', { p_name: 'Revogada', p_activity: 'x', p_has_team: false, p_owner_name: 'x', p_phone: '' })).error, 'convite revogado');
  assert.equal(sql(`select count(*) from public.company_members where user_id in (select id from auth.users where email in ('${EMAIL.semConvite}','${EMAIL.expirado}','${EMAIL.revogado}'))`), '0');
});

test('primeiro uso: dados e logo da empresa, primeiro cliente, orçamento, PDF e OS', async () => {
  const { sb, token } = estado.novo;
  const E = estado.empresa;
  assert.equal((await sb.from('companies').update({ phone: '11 4000-1234', email: 'contato@gelobom.invalid', tax_id: '12.345.678/0001-90' }).eq('id', E)).error, null);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
  const up = await sb.storage.from('zt-branding').upload(`${E}/logo.png`, png, { contentType: 'image/png', upsert: true });
  assert.equal(up.error, null, 'logo enviada');
  assert.equal((await sb.from('companies').update({ logo_path: `${E}/logo.png` }).eq('id', E)).error, null);

  const { data: cliente, error: eCliente } = await sb.from('clients').insert({ company_id: E, name: 'Condomínio Primeiro', phone: '11 3000-0000', address: 'Rua Um, 1' }).select('id').single();
  assert.equal(eCliente, null);
  const pedido = crypto.randomUUID();
  const linha = { client_id: cliente.id, status: 'draft', issue_date: new Date().toISOString().slice(0, 10), discount: 0, surcharge: 0, payment_terms: 'Pix' };
  const itens = [{ kind: 'free', name: 'Instalação de split', unit: 'serviço', quantity: 1, unit_price: 450, position: 0 }];
  const { data: orcamento, error: eOrc } = await sb.rpc('zt_save_quote_idempotent', { p_company: E, p_quote: null, p_request: pedido, p_row: linha, p_items: itens });
  assert.equal(eOrc, null);
  estado.orcamento = orcamento;
  assert.ok(sql(`select number from public.quotes where id='${orcamento}'`), 'orçamento numerado');

  // PDF pela rota real da Vercel (o mesmo gerador da Edge Function), com o token do proprietário, contra o banco local.
  process.env.VERCEL_ENV = 'development';
  process.env.SUPABASE_URL = 'https://xadoktssibuuebzzjrhv.supabase.co';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_AIJvagsmB3vknIW9ykFERQ_T7aCkl5e';
  const { default: rotaPdf } = await import('../../api/quote-pdf.js');
  const fetchReal = globalThis.fetch;
  globalThis.fetch = (url, init = {}) => {
    const headers = new Headers(init.headers || {});
    if (headers.has('apikey')) headers.set('apikey', ANON);
    return fetchReal(String(url).replace('https://xadoktssibuuebzzjrhv.supabase.co', LOCAL), { ...init, headers });
  };
  const res = { statusCode: 0, headers: {}, body: null, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; } };
  try {
    await rotaPdf({ method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: { quoteId: orcamento, companyId: E } }, res);
  } finally { globalThis.fetch = fetchReal; }
  assert.equal(res.statusCode, 200, JSON.stringify(res.body).slice(0, 200));
  assert.equal(Buffer.from(res.body).subarray(0, 5).toString('latin1'), '%PDF-');

  const aprovar = await sb.rpc('zt_save_quote_idempotent', { p_company: E, p_quote: orcamento, p_request: crypto.randomUUID(), p_row: { ...linha, status: 'approved' }, p_items: itens });
  assert.equal(aprovar.error, null);
  const amanha = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const { data: os, error: eOs } = await sb.rpc('zt_create_work_order_from_quote', { p_quote: orcamento, p_assigned_to: estado.novo.user.id, p_scheduled_date: amanha, p_scheduled_time: '09:00' });
  assert.equal(eOs, null);
  assert.equal(sql(`select status||'|'||(quote_id='${orcamento}')::text from public.work_orders where id='${os}'`), 'scheduled|true');
});

test('proprietário convida técnico; técnico entra só na empresa certa, sem poderes de dono; convite expirado não vale', async () => {
  const { sb } = estado.novo;
  const E = estado.empresa;
  assert.equal((await sb.from('company_invites').insert({ company_id: E, email: EMAIL.tecnico, role: 'technician', invited_by: estado.novo.user.id, name: 'Técnico Novo' })).error, null);
  assert.equal((await sb.from('company_invites').insert({ company_id: E, email: EMAIL.tecnicoExpirado, role: 'technician', invited_by: estado.novo.user.id })).error, null);
  sql(`update public.company_invites set expires_at = now() - interval '1 minute' where email='${EMAIL.tecnicoExpirado}'`);

  const tecnico = await cadastrar(EMAIL.tecnico, 'team_invite');
  assert.equal((await tecnico.sb.rpc('zt_accept_invites')).error, null);
  assert.equal((await tecnico.sb.rpc('zt_accept_invites')).error, null, 'repetir não duplica');
  assert.equal(sql(`select string_agg(company_id::text||'/'||role||'/'||status, ',') from public.company_members where user_id='${tecnico.user.id}'`), `${E}/technician/active`);
  assert.equal(sql(`select (accepted_at is not null)::text from public.company_invites where email='${EMAIL.tecnico}'`), 'true', 'convite de técnico de uso único');
  const { data: empresas } = await tecnico.sb.from('companies').select('id');
  assert.deepEqual(empresas.map((c) => c.id), [E]);
  assert.ok((await tecnico.sb.from('company_invites').insert({ company_id: E, email: 'outro@exemplo.invalid', role: 'technician' })).error, 'técnico não convida');
  assert.ok((await tecnico.sb.rpc('zt_platform_create_beta_invite', { p_email: 'x@exemplo.invalid', p_valid_days: 7 })).error, 'técnico não é admin');
  estado.tecnico = tecnico;

  const tarde = await cadastrar(EMAIL.tecnicoExpirado, 'team_invite');
  await tarde.sb.rpc('zt_accept_invites');
  assert.equal(sql(`select count(*) from public.company_members where user_id='${tarde.user.id}'`), '0', 'convite de técnico expirado não dá acesso');
});

test('cobrança manual: trial vencido bloqueia escrita (leitura continua); renovação, suspensão, reativação e plano', async () => {
  const { sb } = estado.novo;
  const E = estado.empresa;
  const novoCliente = (nome) => sb.from('clients').insert({ company_id: E, name: nome });

  sql(`update public.subscriptions set current_period_start = (now() at time zone 'America/Sao_Paulo')::date - 15, current_period_end = (now() at time zone 'America/Sao_Paulo')::date - 1 where company_id='${E}'`);
  assert.equal((await sb.rpc('zt_refresh_subscription_status', { p_company: E })).data, 'suspended', 'trial vencido vira suspensa');
  assert.ok((await novoCliente('Bloqueado 1')).error, 'escrita bloqueada');
  assert.ok(((await sb.from('clients').select('id').eq('company_id', E)).data || []).length >= 1, 'leitura continua');

  assert.equal((await sb.rpc('zt_platform_renew_subscription', { p_company: E, p_period_end: '2099-01-01', p_status: 'active', p_reason: 'tentativa' })).error?.code, '42501', 'proprietário não se renova');
  const renovou = await admin().rpc('zt_platform_renew_subscription', { p_company: E, p_period_end: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10), p_status: 'active', p_reason: 'Pix recebido: primeira mensalidade' });
  assert.equal(renovou.error, null);
  assert.equal((await novoCliente('Liberado 1')).error, null, 'pagamento registrado libera a escrita');

  assert.equal((await admin().rpc('zt_platform_set_subscription_status', { p_company: E, p_status: 'suspended' })).error, null);
  assert.ok((await novoCliente('Bloqueado 2')).error, 'suspensa: somente leitura');
  assert.ok((await estado.tecnico.sb.from('clients').insert({ company_id: E, name: 'Técnico bloqueado' })).error, 'vale para o técnico também');
  assert.equal((await admin().rpc('zt_platform_set_subscription_status', { p_company: E, p_status: 'active' })).error, null);
  assert.equal((await novoCliente('Liberado 2')).error, null, 'reativada');

  const plano = await admin().rpc('zt_platform_set_subscription_plan', { p_company: E, p_plan: 'Fundador', p_amount: 49.9, p_reason: 'preço dos 10 primeiros clientes' });
  assert.equal(plano.error, null);
  assert.equal(sql(`select plan||'|'||amount from public.subscriptions where company_id='${E}'`), 'Fundador|49.90');
  assert.equal(sql(`select string_agg(action, ',' order by created_at) from public.platform_audit_logs where company_id='${E}'`),
    'subscription_renewed,subscription_status_changed,subscription_status_changed,subscription_plan_changed', 'toda intervenção auditada');
  const { data: uso } = await admin().rpc('zt_platform_company_usage');
  const linha = uso.find((u) => u.company_id === E);
  assert.equal(linha.pdfs_hoje, 1, 'o PDF gerado aparece no uso');
  assert.equal(linha.proprietarios, 1); assert.equal(linha.tecnicos, 1);
  assert.equal((await sb.rpc('zt_platform_company_usage')).error?.code, '42501', 'proprietário não vê o uso da plataforma');
});

test('cross-tenant: nova empresa e empresa B não se enxergam; usuário sem empresa não vê nada', async () => {
  const donoB = await entrar(EMAIL.donoB);
  const E = estado.empresa;
  for (const [quem, sb, propria, alheia] of [['novo', estado.novo.sb, E, EMP_B], ['dono B', donoB.sb, EMP_B, E], ['técnico', estado.tecnico.sb, E, EMP_B]]) {
    assert.deepEqual(((await sb.from('companies').select('id')).data || []).map((c) => c.id), [propria], `${quem}: só a própria empresa`);
    assert.deepEqual((await sb.from('clients').select('id').eq('company_id', alheia)).data, [], `${quem}: clientes alheios invisíveis`);
    assert.deepEqual((await sb.from('quotes').select('id').eq('company_id', alheia)).data, [], `${quem}: orçamentos alheios invisíveis`);
  }
  assert.ok((await donoB.sb.from('clients').insert({ company_id: E, name: 'Invasão' })).error, 'dono B não escreve na nova empresa');
  const semEmpresa = await entrar(EMAIL.semConvite);
  for (const tabela of ['companies', 'clients', 'quotes', 'work_orders', 'subscriptions']) {
    assert.deepEqual((await semEmpresa.sb.from(tabela).select('id').limit(3)).data, [], `sem empresa: ${tabela}`);
  }
});

test('métricas e planos são só do administrador com MFA: dono, técnico e sem empresa não chamam nem contornam pelas tabelas', async () => {
  const E = estado.empresa;
  const semEmpresa = await entrar(EMAIL.semConvite);
  const antes = sql(`select plan||'|'||amount||'|'||status||'|'||current_period_end from public.subscriptions where company_id='${E}'`);
  const auditoriaAntes = sql(`select count(*) from public.platform_audit_logs where company_id='${E}'`);
  for (const [quem, sb, uid] of [['dono', estado.novo.sb, estado.novo.user.id], ['técnico', estado.tecnico.sb, estado.tecnico.user.id], ['sem empresa', semEmpresa.sb, semEmpresa.user.id]]) {
    // RPCs administrativas: 42501 para quem não é admin da plataforma.
    assert.equal((await sb.rpc('zt_platform_company_usage')).error?.code, '42501', `${quem}: uso`);
    assert.equal((await sb.rpc('zt_platform_set_subscription_plan', { p_company: E, p_plan: 'Grátis', p_amount: 0, p_reason: 'tentativa' })).error?.code, '42501', `${quem}: plano`);
    assert.equal((await sb.rpc('zt_platform_renew_subscription', { p_company: E, p_period_end: '2099-12-31', p_status: 'active', p_reason: 'tentativa' })).error?.code, '42501', `${quem}: renovar`);
    assert.equal((await sb.rpc('zt_platform_set_subscription_status', { p_company: E, p_status: 'active' })).error?.code, '42501', `${quem}: status`);
    // Sem atalho pelas tabelas: assinatura não muda; uso e auditoria não são legíveis.
    const direto = await sb.from('subscriptions').update({ plan: 'Grátis', amount: 0, current_period_end: '2099-12-31' }).eq('company_id', E).select('id');
    assert.ok(direto.error || (direto.data || []).length === 0, `${quem}: update direto na assinatura`);
    for (const tabela of ['platform_audit_logs', 'document_usage_events', 'ai_usage_events']) {
      const r = await sb.from(tabela).select('*').limit(5);
      assert.ok(r.error || (r.data || []).length === 0, `${quem}: ${tabela} legível`);
    }
    // Ninguém se promove a administrador pelo app.
    const promover = await sb.from('profiles').update({ is_platform_admin: true }).eq('id', uid).select('id');
    assert.ok(promover.error || (promover.data || []).length === 0, `${quem}: autopromoção`);
    assert.equal(sql(`select is_platform_admin::text from public.profiles where id='${uid}'`), 'false', `${quem}: continua sem flag`);
  }
  assert.equal(sql(`select plan||'|'||amount||'|'||status||'|'||current_period_end from public.subscriptions where company_id='${E}'`), antes, 'assinatura intacta');
  assert.equal(sql(`select count(*) from public.platform_audit_logs where company_id='${E}'`), auditoriaAntes, 'nenhuma auditoria nova');
});
