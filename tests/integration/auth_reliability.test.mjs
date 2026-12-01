// Autenticação de ponta a ponta contra o Supabase local REAL (GoTrue + PostgREST + RLS), com o supabase-js
// do app. Cada "aparelho" é um cliente com o próprio armazenamento (como o localStorage de um navegador).
// Cobre: login válido/inválido, sessão restaurada ao reabrir, refresh, sessões independentes por aparelho,
// sair local × global, usuário bloqueado, membro desativado, recuperação de senha com o link real do GoTrue
// (inclusive link reusado/expirado e redirect fora da lista), anti-enumeração, usuário sem empresa e
// tentativa cross-tenant. Os dados são criados e apagados por este teste.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import {
  lerRetornoAuth, mensagemErroAuth, mensagemRetornoAuth, ehFalhaDeRede, MENSAGEM_RECUPERACAO_NEUTRA,
} from '../../src/lib/authFluxo.js';

const DB_URL = process.env.DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const LOCAL = process.env.ZT_TEST_SUPABASE_URL || 'http://127.0.0.1:54321';
const PUBLISHABLE = process.env.ZT_TEST_PUBLISHABLE_KEY || 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';
// Site URL e lista permitida do GoTrue local (supabase/config.toml da CI): http://127.0.0.1:3000.
const SITE_LOCAL = 'http://127.0.0.1:3000';

const EMP_A = 'a7a00000-0000-4000-8000-00000000000a';
const EMP_X = 'a7a00000-0000-4000-8000-00000000000b';
const DONO = 'a7a00000-0000-4000-8000-0000000000a1';
const TEC = 'a7a00000-0000-4000-8000-0000000000a2';
const SEM_EMPRESA = 'a7a00000-0000-4000-8000-0000000000a3';
const DONO_X = 'a7a00000-0000-4000-8000-0000000000b1';
const RECUPERA = 'a7a00000-0000-4000-8000-0000000000a4';
const USUARIOS = [DONO, TEC, SEM_EMPRESA, DONO_X, RECUPERA];
const email = (id) => `auth-${id.slice(-3)}@exemplo.invalid`;
const SENHA = 'senha-de-teste-123';

const sql = (texto) => execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-At', DB_URL, '-c', texto], { encoding: 'utf8' }).trim();
const lista = (ids) => ids.map((id) => `'${id}'`).join(',');

const limpar = () => sql(`
  set session_replication_role = replica;
  delete from public.company_members where company_id in (${lista([EMP_A, EMP_X])});
  delete from public.subscriptions where company_id in (${lista([EMP_A, EMP_X])});
  delete from public.companies where id in (${lista([EMP_A, EMP_X])});
  delete from public.profiles where id in (${lista(USUARIOS)});
  delete from auth.one_time_tokens where user_id in (${lista(USUARIOS)});
  delete from auth.refresh_tokens where user_id in (${lista(USUARIOS)});
  delete from auth.sessions where user_id in (${lista(USUARIOS)});
  delete from auth.identities where user_id in (${lista(USUARIOS)});
  delete from auth.users where id in (${lista(USUARIOS)});
  set session_replication_role = origin;`);

before(() => {
  limpar();
  const usuario = (id) => `
    insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,
      confirmation_token,recovery_token,email_change_token_new,email_change,email_change_token_current,phone_change,phone_change_token,reauthentication_token)
      values ('00000000-0000-0000-0000-000000000000','${id}','authenticated','authenticated','${email(id)}',crypt('${SENHA}',gen_salt('bf')),now(),
        '{"provider":"email","providers":["email"]}','{}',now(),now(),'','','','','','','','');
    insert into auth.identities(id,user_id,provider_id,identity_data,provider,created_at,updated_at)
      values (gen_random_uuid(),'${id}','${id}',jsonb_build_object('sub','${id}','email','${email(id)}','email_verified',true),'email',now(),now());
    insert into public.profiles(id,full_name,email) values ('${id}','${email(id)}','${email(id)}');`;
  sql(`
    set session_replication_role = replica;
    ${USUARIOS.map(usuario).join('\n')}
    insert into public.companies(id,name,has_team,owner_name) values ('${EMP_A}','Auth Empresa A',true,'Dono A'), ('${EMP_X}','Auth Empresa X',true,'Dono X');
    insert into public.subscriptions(company_id,status,current_period_start,current_period_end) values
      ('${EMP_A}','active',current_date,current_date+30), ('${EMP_X}','active',current_date,current_date+30);
    insert into public.company_members(company_id,user_id,role,status) values
      ('${EMP_A}','${DONO}','owner','active'), ('${EMP_A}','${TEC}','technician','active'), ('${EMP_X}','${DONO_X}','owner','active');
    set session_replication_role = origin;`);
});
after(() => limpar());

// Um "aparelho": cliente do app com armazenamento próprio. Sem timers de refresh no teste (renovação explícita).
const memoria = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, removeItem: (k) => { m.delete(k); }, m }; };
const aparelho = (storage = memoria()) => ({
  storage,
  sb: createClient(LOCAL, PUBLISHABLE, { auth: { storage, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false, flowType: 'implicit' } }),
});
const entrar = async (id, senha = SENHA, a = aparelho()) => {
  const r = await a.sb.auth.signInWithPassword({ email: email(id), password: senha });
  return { ...a, ...r };
};

test('login válido entra; senha errada e e-mail inexistente dão a MESMA mensagem em português', async () => {
  const ok = await entrar(DONO);
  assert.equal(ok.error, null);
  assert.equal(ok.data.user.id, DONO);
  const senhaErrada = await entrar(DONO, 'senha-errada-999');
  const inexistente = await ok.sb.auth.signInWithPassword({ email: 'ninguem-aqui@exemplo.invalid', password: 'qualquer-coisa-1' });
  assert.equal(senhaErrada.error.code, 'invalid_credentials');
  const msg = (e) => mensagemErroAuth(e, { contexto: 'entrar' });
  assert.equal(msg(senhaErrada.error), 'E-mail ou senha incorretos.');
  assert.equal(msg(inexistente.error), msg(senhaErrada.error), 'login não revela se a conta existe');
  assert.equal(ehFalhaDeRede(senhaErrada.error), false, 'senha errada nunca vira "sem internet"');
});

test('sessão persiste ao reabrir (mesmo armazenamento) e o token renova', async () => {
  const primeiro = await entrar(DONO);
  const reaberto = aparelho(primeiro.storage); // fechar e abrir o navegador: novo cliente, mesmo localStorage
  const { data: restaurada } = await reaberto.sb.auth.getSession();
  assert.equal(restaurada.session?.user?.id, DONO);
  const antes = restaurada.session.access_token;
  const { data: renovada, error } = await reaberto.sb.auth.refreshSession();
  assert.equal(error, null);
  assert.notEqual(renovada.session.access_token, antes, 'token renovado');
  const { data: eu } = await reaberto.sb.auth.getUser();
  assert.equal(eu.user.id, DONO);
});

test('aparelhos independentes: sair LOCAL não derruba o outro; sair GLOBAL derruba todos', async () => {
  const notebook = await entrar(DONO);
  const celular = await entrar(DONO);
  const refreshNotebook = notebook.data.session.refresh_token;
  assert.equal((await notebook.sb.auth.signOut({ scope: 'local' })).error, null);
  assert.equal((await notebook.sb.auth.getSession()).data.session, null, 'notebook saiu');
  assert.equal((await celular.sb.auth.getUser()).data.user?.id, DONO, 'celular continua logado');
  assert.equal((await celular.sb.auth.refreshSession()).error, null, 'celular continua renovando');
  // O refresh token do notebook foi revogado no servidor: não serve mais em lugar nenhum.
  const reuso = await aparelho().sb.auth.refreshSession({ refresh_token: refreshNotebook });
  assert.ok(reuso.error, 'refresh token do aparelho que saiu foi revogado');

  const outroNotebook = await entrar(DONO);
  assert.equal((await celular.sb.auth.signOut({ scope: 'global' })).error, null);
  const depois = await outroNotebook.sb.auth.refreshSession();
  assert.ok(depois.error, 'sair de todos os aparelhos revoga as outras sessões');
  assert.equal(mensagemErroAuth(depois.error, { contexto: 'entrar' }), 'Sua sessão expirou. Entre novamente.');
});

test('usuário bloqueado perde o acesso no próximo refresh e no login; membro desativado perde os dados pela RLS', async () => {
  const tec = await entrar(TEC);
  const { data: empresasAntes } = await tec.sb.from('companies').select('id');
  assert.deepEqual(empresasAntes.map((c) => c.id), [EMP_A]);

  sql(`update public.company_members set status='disabled' where company_id='${EMP_A}' and user_id='${TEC}'`);
  const { data: empresasDesativado } = await tec.sb.from('companies').select('id');
  assert.deepEqual(empresasDesativado, [], 'membro desativado não vê mais a empresa');
  sql(`update public.company_members set status='active' where company_id='${EMP_A}' and user_id='${TEC}'`);

  sql(`update auth.users set banned_until = now() + interval '1 day' where id='${TEC}'`);
  try {
    const refresh = await tec.sb.auth.refreshSession();
    assert.ok(refresh.error, 'refresh recusado para usuário bloqueado');
    const login = await entrar(TEC);
    assert.equal(login.error?.code, 'user_banned');
    assert.equal(mensagemErroAuth(login.error, { contexto: 'entrar' }), 'Este acesso está bloqueado. Fale com o responsável pela sua empresa.');
  } finally {
    sql(`update auth.users set banned_until = null where id='${TEC}'`);
  }
});

// O link do e-mail é /auth/v1/verify?token=<recovery_token>&type=recovery&redirect_to=...; o GoTrue guarda esse mesmo valor.
const linkDeRecuperacao = (redirectTo) => {
  const token = sql(`select recovery_token from auth.users where id='${RECUPERA}'`);
  assert.match(token, /^[0-9a-f]{56}$/, 'GoTrue emitiu o token de recuperação');
  return `${LOCAL}/auth/v1/verify?token=${token}&type=recovery&redirect_to=${encodeURIComponent(redirectTo)}`;
};
const seguir = async (url) => {
  const r = await fetch(url, { redirect: 'manual' });
  assert.equal(r.status, 303);
  return r.headers.get('location');
};

test('recuperação de senha de ponta a ponta: link real → tela de nova senha → senha trocada → link não serve duas vezes', async () => {
  const app = aparelho();
  const pedido = await app.sb.auth.resetPasswordForEmail(email(RECUPERA), { redirectTo: `${SITE_LOCAL}/` });
  assert.equal(pedido.error, null);
  const link = linkDeRecuperacao(`${SITE_LOCAL}/`);

  const volta = await seguir(link);
  assert.ok(volta.startsWith(`${SITE_LOCAL}/#`), 'volta para o endereço permitido com tokens no #hash');
  const retorno = lerRetornoAuth(volta);
  assert.equal(retorno.tipo, 'recovery', 'o app reconhece o link de recuperação');
  assert.equal(retorno.temTokens, true);
  assert.equal(retorno.erro, null);

  // A sessão de recuperação é a que o app recebe pelo #hash; com ela a tela de nova senha chama updateUser.
  const hash = new URLSearchParams(new URL(volta).hash.slice(1));
  const { error: eSessao } = await app.sb.auth.setSession({ access_token: hash.get('access_token'), refresh_token: hash.get('refresh_token') });
  assert.equal(eSessao, null);
  const igual = await app.sb.auth.updateUser({ password: SENHA });
  assert.equal(igual.error?.code, 'same_password');
  assert.equal(mensagemErroAuth(igual.error, { contexto: 'nova_senha' }), 'A nova senha precisa ser diferente da senha atual.');
  const nova = 'nova-senha-forte-456';
  assert.equal((await app.sb.auth.updateUser({ password: nova })).error, null);
  // Concluir a recuperação encerra todas as sessões da conta (escopo global).
  assert.equal((await app.sb.auth.signOut({ scope: 'global' })).error, null);
  assert.equal((await entrar(RECUPERA, nova)).error, null, 'entra com a senha nova');
  assert.equal((await entrar(RECUPERA, SENHA)).error?.code, 'invalid_credentials', 'senha antiga não entra mais');

  // O mesmo link de novo: o GoTrue devolve erro no #hash, que o app transforma em "link expirado" + pedir outro.
  const reuso = await seguir(link);
  const erroReuso = lerRetornoAuth(reuso);
  assert.equal(erroReuso.temTokens, false);
  assert.equal(erroReuso.erro?.codigo, 'otp_expired');
  assert.equal(mensagemRetornoAuth(erroReuso.erro), 'Este link expirou ou já foi usado. Peça um novo link abaixo.');
});

test('causa do incidente reproduzida: redirect fora da lista permitida volta para a Site URL, não para o app', async () => {
  // Mesmo mecanismo de Production: ziistec.vercel.app/ziistec.com fora de "Redirect URLs" → o GoTrue usa a Site URL.
  const fora = await seguir(`${LOCAL}/auth/v1/verify?token=token-inexistente&type=recovery&redirect_to=${encodeURIComponent('https://ziistec.vercel.app/')}`);
  assert.ok(fora.startsWith(SITE_LOCAL), `redirect não permitido caiu na Site URL (${fora.slice(0, 40)})`);
  assert.ok(!fora.includes('ziistec.vercel.app'));
  const dentro = await seguir(`${LOCAL}/auth/v1/verify?token=token-inexistente&type=recovery&redirect_to=${encodeURIComponent(`${SITE_LOCAL}/`)}`);
  assert.equal(lerRetornoAuth(dentro).erro?.codigo, 'otp_expired');
});

test('pedido de recuperação não revela se o e-mail existe: toda resposta do servidor vira a mesma confirmação', async () => {
  const app = aparelho();
  const respostas = [
    await app.sb.auth.resetPasswordForEmail('ninguem-cadastrado@exemplo.invalid', { redirectTo: `${SITE_LOCAL}/` }),
    await app.sb.auth.resetPasswordForEmail(email(SEM_EMPRESA), { redirectTo: `${SITE_LOCAL}/` }),
    await app.sb.auth.resetPasswordForEmail(email(SEM_EMPRESA), { redirectTo: `${SITE_LOCAL}/` }), // repetido: pode vir limite
  ];
  // Regra da tela: só falha de rede vira erro; qualquer outra resposta mostra a confirmação neutra.
  const tela = (r) => (r.error && ehFalhaDeRede(r.error) ? mensagemErroAuth(r.error, { contexto: 'recuperar' }) : MENSAGEM_RECUPERACAO_NEUTRA);
  assert.deepEqual(new Set(respostas.map(tela)), new Set([MENSAGEM_RECUPERACAO_NEUTRA]));
  for (const r of respostas) if (r.error) assert.equal(mensagemErroAuth(r.error, { contexto: 'recuperar' }), MENSAGEM_RECUPERACAO_NEUTRA);
});

test('usuário sem empresa (ex.: entrou com Google sem convite) não vê dados e não cria empresa sem convite beta', async () => {
  const novo = await entrar(SEM_EMPRESA);
  for (const tabela of ['companies', 'company_members', 'clients', 'quotes', 'subscriptions']) {
    const { data, error } = await novo.sb.from(tabela).select('*').limit(5);
    assert.equal(error, null, tabela);
    assert.deepEqual(data, [], `${tabela}: nada de nenhuma empresa`);
  }
  const convite = await novo.sb.rpc('zt_beta_invite_status');
  assert.equal(convite.data?.invited, false);
  const criar = await novo.sb.rpc('zt_create_company', { p_name: 'Tentativa', p_activity: 'x', p_has_team: false, p_owner_name: 'x', p_phone: '' });
  assert.ok(criar.error, 'servidor recusa criar empresa sem convite');
  assert.equal(sql(`select count(*) from public.company_members where user_id='${SEM_EMPRESA}'`), '0');
});

test('proprietário e técnico só veem a própria empresa; leitura de outra empresa volta vazia', async () => {
  for (const id of [DONO, TEC]) {
    const u = await entrar(id);
    const { data: proprias } = await u.sb.from('companies').select('id');
    assert.deepEqual(proprias.map((c) => c.id), [EMP_A], `${id}: só a empresa A`);
    const { data: alheia } = await u.sb.from('companies').select('id').eq('id', EMP_X);
    assert.deepEqual(alheia, [], `${id}: empresa X invisível`);
    const { data: membrosX } = await u.sb.from('company_members').select('user_id').eq('company_id', EMP_X);
    assert.deepEqual(membrosX, []);
  }
});
