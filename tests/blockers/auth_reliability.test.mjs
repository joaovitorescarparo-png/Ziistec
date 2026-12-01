import test from 'node:test';
import assert from 'node:assert/strict';
import * as authFluxo from '../../src/lib/authFluxo.js';
import * as supabaseConfig from '../../src/lib/supabaseConfig.js';
import * as formDrafts from '../../src/lib/formDrafts.js';
import { resolverRedirectAuth } from '../../src/lib/authRedirect.js';
import { harness, content, find, nodes, read, tick, armazenamento } from './support/react-harness.mjs';

/*
  Incidente "entrar com Google e recuperar senha parecem falta de internet" (2026-12):
  - causa de configuração: Site URL do Auth de Production apontando para um preview antigo de Staging e
    Redirect URLs sem os hosts de Production; o Google desligado no Supabase;
  - causas no app, cobertas aqui: link expirado sem mensagem, recuperação sem tela própria, "sem internet"
    para qualquer falha de fetch, Sair derrubando todos os aparelhos, recuperação perdida ao recarregar.
*/

const {
  lerRetornoAuth, urlSemRetornoAuth, mensagemRetornoAuth, mensagemErroAuth, validarNovaSenha,
  MENSAGEM_RECUPERACAO_NEUTRA, AVISO_LOGIN_CHAVE, RECUPERACAO_CHAVE,
} = authFluxo;

// ------------------------------------------------------------------ retorno do Auth na URL
test('lê o retorno do Auth: recuperação com tokens, link expirado, erro em query e hash que não é do Auth', () => {
  const rec = lerRetornoAuth('https://ziistec.com/#access_token=a.b.c&refresh_token=r&expires_in=3600&token_type=bearer&type=recovery');
  assert.deepEqual({ ...rec }, { tipo: 'recovery', temTokens: true, erro: null });
  const exp = lerRetornoAuth('https://ziistec.vercel.app/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired&sb=');
  assert.equal(exp.temTokens, false);
  assert.equal(exp.erro.codigo, 'otp_expired');
  assert.equal(exp.erro.descricao, 'Email link is invalid or has expired');
  assert.equal(lerRetornoAuth('https://ziistec.com/?error=server_error&error_description=Unable+to+exchange+external+code').erro.erro, 'server_error');
  assert.deepEqual({ ...lerRetornoAuth('https://ziistec.com/#secao') }, { tipo: null, temTokens: false, erro: null });
  assert.deepEqual({ ...lerRetornoAuth('não é url') }, { tipo: null, temTokens: false, erro: null });
});

test('limpa da URL só os parâmetros do Auth e mantém o resto', () => {
  assert.equal(urlSemRetornoAuth('https://ziistec.com/os/12?aba=fotos#error=access_denied&error_code=otp_expired'), '/os/12?aba=fotos');
  assert.equal(urlSemRetornoAuth('https://ziistec.com/?error=server_error&error_description=x&aba=1'), '/?aba=1');
  assert.equal(urlSemRetornoAuth('https://ziistec.com/os/12?aba=fotos#secao'), null, 'nada do Auth: não mexe');
  assert.equal(urlSemRetornoAuth('https://ziistec.com/'), null);
});

test('mensagens do retorno: expirado/usado, Google desligado, falha do Google e genérico', () => {
  assert.equal(mensagemRetornoAuth({ erro: 'access_denied', codigo: 'otp_expired', descricao: 'Email link is invalid or has expired' }), 'Este link expirou ou já foi usado. Peça um novo link abaixo.');
  assert.equal(mensagemRetornoAuth({ erro: 'validation_failed', codigo: '', descricao: 'Unsupported provider: provider is not enabled' }), 'O login com Google ainda não está disponível. Entre com e-mail e senha.');
  assert.equal(mensagemRetornoAuth({ erro: 'server_error', codigo: 'bad_oauth_state', descricao: 'OAuth state invalid' }), 'Não foi possível concluir o login com o Google. Tente novamente.');
  assert.equal(mensagemRetornoAuth(null), null);
});

// ------------------------------------------------------------------ erros em português, sem enumeração
test('erros do Auth: rede ≠ servidor, limite, credenciais, bloqueio, provedor, senha, sessão', () => {
  const rede = { name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 };
  assert.equal(mensagemErroAuth(rede, { online: true }), 'Não foi possível falar com o servidor de login agora. Tente novamente em instantes.');
  assert.equal(mensagemErroAuth({ message: 'Load failed' }, { online: false }), 'Você está sem internet. Verifique a conexão e tente novamente.');
  assert.equal(mensagemErroAuth({ status: 429, code: 'over_request_rate_limit', message: 'Request rate limit reached' }), 'Muitas tentativas em pouco tempo. Aguarde um minuto e tente novamente.');
  assert.equal(mensagemErroAuth({ status: 400, code: 'invalid_credentials', message: 'Invalid login credentials' }), 'E-mail ou senha incorretos.');
  assert.equal(mensagemErroAuth({ status: 400, code: 'user_banned', message: 'User is banned' }), 'Este acesso está bloqueado. Fale com o responsável pela sua empresa.');
  assert.equal(mensagemErroAuth({ status: 400, code: 'validation_failed', message: 'Unsupported provider: provider is not enabled' }, { contexto: 'google' }), 'O login com Google ainda não está disponível. Entre com e-mail e senha.');
  assert.equal(mensagemErroAuth({ status: 422, code: 'same_password', message: 'New password should be different from the old password.' }, { contexto: 'nova_senha' }), 'A nova senha precisa ser diferente da senha atual.');
  assert.equal(mensagemErroAuth({ name: 'AuthSessionMissingError', message: 'Auth session missing!' }, { contexto: 'nova_senha' }), 'Seu link de recuperação expirou. Peça um novo link para criar a senha.');
  assert.equal(mensagemErroAuth({ status: 401, message: 'JWT expired' }), 'Sua sessão expirou. Entre novamente.');
});

test('recuperação sem login nunca revela se o e-mail existe: qualquer resposta do servidor vira a mesma confirmação', () => {
  for (const erro of [
    { status: 429, code: 'over_email_send_rate_limit', message: 'For security purposes, you can only request this after 2 seconds.' },
    { status: 400, code: 'email_address_not_authorized', message: 'Email address "x@y.z" cannot be used as it is not authorized' },
    { status: 500, code: 'unexpected_failure', message: 'Error sending recovery email' },
    { status: 422, code: 'validation_failed', message: 'Unable to validate email address: invalid format' },
  ]) assert.equal(mensagemErroAuth(erro, { contexto: 'recuperar' }), MENSAGEM_RECUPERACAO_NEUTRA, erro.code);
  assert.notEqual(mensagemErroAuth({ name: 'AuthRetryableFetchError', message: 'Failed to fetch' }, { contexto: 'recuperar' }), MENSAGEM_RECUPERACAO_NEUTRA, 'falha de rede é a única exceção: o pedido nem chegou');
});

test('nenhum erro do Auth chega à tela em inglês', () => {
  const ingles = /\b(error|invalid|failed|password|session|request|email|provider|unable|expired)\b/i;
  for (const message of ['Invalid login credentials', 'Email not confirmed', 'Signups not allowed for this instance', 'Something unexpected happened', 'Database error saving new user', 'Token has expired or is invalid']) {
    for (const contexto of ['entrar', 'google', 'nova_senha', 'recuperar']) {
      const texto = mensagemErroAuth({ status: 400, message }, { contexto });
      assert.doesNotMatch(texto, ingles, `${message} / ${contexto}: ${texto}`);
    }
  }
});

test('validação da nova senha: vazia, curta, longa demais (bytes) e confirmação diferente', () => {
  assert.equal(validarNovaSenha('', ''), 'Digite a nova senha.');
  assert.equal(validarNovaSenha('1234567', '1234567'), 'A nova senha precisa ter pelo menos 8 caracteres.');
  assert.equal(validarNovaSenha('ç'.repeat(40), 'ç'.repeat(40)), 'A senha está longa demais. Use até 72 caracteres simples.', '80 bytes em UTF-8');
  assert.equal(validarNovaSenha('senha-forte-1', 'senha-forte-2'), 'As duas senhas precisam ser iguais.');
  assert.equal(validarNovaSenha('senha-forte-1', 'senha-forte-1'), null);
});

// ------------------------------------------------------------------ redirects (Vercel, Hostinger, Preview)
test('redirect do Auth é o próprio host atual em Production (Vercel e Hostinger) e Preview; host estranho é recusado', () => {
  for (const host of ['ziistec.vercel.app', 'ziistec-js-connect.vercel.app', 'ziistec.com', 'www.ziistec.com', 'beta.ziistec.com', 'ziistec-git-ui-v1-v2-merge-js-connect.vercel.app']) {
    assert.equal(resolverRedirectAuth({ origin: `https://${host}`, hostname: host }), `https://${host}/`, host);
  }
  assert.equal(resolverRedirectAuth({ origin: 'http://ziistec.com', hostname: 'ziistec.com' }), '', 'só HTTPS');
  assert.equal(resolverRedirectAuth({ origin: 'https://ziistec.com.golpe.test', hostname: 'ziistec.com.golpe.test' }), '');
  assert.equal(resolverRedirectAuth({ origin: 'http://localhost:5173', hostname: 'localhost', isDev: false }), '', 'localhost só em dev');
  // Hostinger (sem VITE_VERCEL_ENV) resolve Production pelo host; Preview conhecido resolve Staging.
  const base = { prodUrl: 'https://p.supabase.co', prodKey: 'kp', stagingUrl: 'https://s.supabase.co', stagingKey: 'ks' };
  assert.equal(supabaseConfig.resolverConfigSupabase({ ...base, host: 'ziistec.com' }).url, 'https://p.supabase.co');
  assert.equal(supabaseConfig.resolverConfigSupabase({ ...base, host: 'www.ziistec.com' }).url, 'https://p.supabase.co');
  assert.equal(supabaseConfig.resolverConfigSupabase({ ...base, host: 'ziistec.vercel.app', deploymentEnv: 'production' }).url, 'https://p.supabase.co');
  assert.equal(supabaseConfig.resolverConfigSupabase({ ...base, host: 'beta.ziistec.com', deploymentEnv: 'preview' }).url, 'https://s.supabase.co');
  assert.equal(supabaseConfig.resolverConfigSupabase({ ...base, host: 'qualquer.vercel.app', deploymentEnv: 'preview' }).configurado, false);
});

// ------------------------------------------------------------------ cliente Supabase
function carregarSupabase({ href = 'https://ziistec.com/', online = true } = {}) {
  const criados = []; const trocas = [];
  const window = { location: new URL(href), history: { state: null, replaceState: (_s, _t, url) => trocas.push(url) } };
  const h = harness('src/lib/supabase.js', {
    '@supabase/supabase-js': { createClient: (url, key, opts) => { criados.push({ url, key, opts, href: String(window.location) }); return { auth: {} }; } },
    './observabilidade': { reportarErro() {} },
    './supabaseConfig': supabaseConfig,
    './authFluxo': authFluxo,
  }, { window, navigator: { onLine: online }, fetch: async () => ({ ok: true, json: async () => ({ external: { google: false, email: true } }) }) });
  return { mod: h.exports, criados, trocas };
}

test('um único cliente Supabase, com sessão persistente, refresh automático e fluxo implicit explícito', () => {
  const { mod, criados } = carregarSupabase();
  assert.equal(criados.length, 1);
  assert.equal(criados[0].url, 'https://diztevlpbcfqleizswxr.supabase.co', 'ziistec.com (Hostinger) usa Production pelo host');
  assert.deepEqual({ ...criados[0].opts.auth }, { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' });
  assert.equal(mod.configurado, true);
  const fontes = ['src/App.jsx', 'src/main.jsx', 'src/lib/useSessao.js', 'src/screens/Login.jsx', 'src/screens/NovaSenha.jsx', 'src/lib/supabase.js'];
  const chamadas = fontes.reduce((n, f) => n + (read(f).match(/createClient\(/g) || []).length, 0);
  assert.equal(chamadas, 1, 'só src/lib/supabase.js cria cliente');
  const src = read('src/lib/supabase.js');
  assert.ok(src.indexOf('lerRetornoAuth(window.location.href)') < src.indexOf('createClient(runtimeConfig.url'), 'retorno lido antes do cliente consumir o #hash');
  assert.doesNotMatch(src, /storage:\s*(?!.*localStorage)|password.*localStorage|setItem\([^)]*senha/i, 'nada de armazenamento paralelo de senha/token');
});

test('link com erro: o erro é guardado para o login e a URL é limpa antes do cliente; link válido fica para o cliente', () => {
  const comErro = carregarSupabase({ href: 'https://ziistec.com/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired' });
  assert.equal(comErro.mod.retornoAuthInicial.erro.codigo, 'otp_expired');
  assert.deepEqual(comErro.trocas, ['/']);
  const valido = carregarSupabase({ href: 'https://ziistec.com/#access_token=a.b.c&refresh_token=r&type=recovery' });
  assert.equal(valido.mod.retornoAuthInicial.tipo, 'recovery');
  assert.deepEqual(valido.trocas, [], 'tokens ficam no #hash para o detectSessionInUrl');
});

test('mensagemErro: "sem internet" só quando o aparelho está offline', () => {
  assert.equal(carregarSupabase({ online: true }).mod.mensagemErro({ message: 'TypeError: Failed to fetch' }), 'Não foi possível falar com o servidor agora. Tente novamente em instantes.');
  assert.equal(carregarSupabase({ online: false }).mod.mensagemErro({ message: 'TypeError: Failed to fetch' }), 'Você está sem internet. Verifique a conexão e tente novamente.');
});

test('Google desligado no Supabase é detectado antes de sair do app', async () => {
  const { mod } = carregarSupabase();
  assert.equal(await mod.verificarProvedorAuth('google'), 'inativo');
  assert.equal(await mod.verificarProvedorAuth('email'), 'ativo');
});

// ------------------------------------------------------------------ tela de login
function login({ retorno = { tipo: null, temTokens: false, erro: null }, provedor = 'ativo', reset = async () => ({ data: {}, error: null }), entrar = async () => ({ error: null }), sessao = armazenamento(), online = true } = {}) {
  const chamadas = { reset: [], oauth: [], entrar: [] };
  const supabase = { auth: {
    signInWithPassword: async (a) => { chamadas.entrar.push(a); return entrar(a); },
    signUp: async () => ({ data: { session: null }, error: null }),
    signInWithOAuth: async (a) => { chamadas.oauth.push(a); return { data: {}, error: null }; },
    resetPasswordForEmail: async (...a) => { chamadas.reset.push(a); return reset(...a); },
  } };
  const h = harness('src/screens/Login.jsx', {
    '../lib/supabase': { supabase, mensagemErro: (e) => String(e?.message || e), configurado: true, retornoAuthInicial: retorno, verificarProvedorAuth: async () => provedor },
    '../lib/authFluxo': authFluxo,
    '../lib/authRedirect': { redirectAuthAtual: () => 'https://ziistec.com/' },
    '../components/ZiisTecBrand': { ZiisTecAppMark: () => null },
    '../lib/betaFlags': { googleAuthHabilitado: () => true },
  }, { window: { sessionStorage: sessao }, navigator: { onLine: online } });
  return { render: () => h.render(h.exports.default), chamadas, sessao };
}
const digitarEmail = (tree, valor) => nodes(tree).find((n) => n.type === 'input' && n.props.type === 'email').props.onChange({ target: { value: valor } });

test('Esqueci minha senha abre a tela própria; envia com loading e confirmação neutra; segundo pedido espera 60 s', async () => {
  let liberar; const pendente = new Promise((r) => { liberar = r; });
  const l = login({ reset: () => pendente });
  let tree = l.render();
  find(tree, 'button', 'Esqueci minha senha').props.onClick();
  tree = l.render();
  assert.ok(content(tree).includes('Recuperar acesso'));
  digitarEmail(tree, '  dono@empresa.com ');
  tree = l.render();
  const envio = find(tree, 'Botao', 'Enviar link de recuperação').props.onClick();
  tree = l.render();
  assert.ok(content(tree).includes('Enviando…'), 'loading durante o envio');
  liberar({ data: {}, error: null }); await envio;
  tree = l.render();
  assert.equal(l.chamadas.reset.length, 1);
  assert.equal(l.chamadas.reset[0][0], 'dono@empresa.com');
  assert.equal(l.chamadas.reset[0][1].redirectTo, 'https://ziistec.com/');
  assert.ok(content(tree).includes(MENSAGEM_RECUPERACAO_NEUTRA));
  await find(tree, 'Botao', 'Enviar novo link').props.onClick();
  tree = l.render();
  assert.equal(l.chamadas.reset.length, 1, 'não reenviou dentro do intervalo');
  assert.match(content(tree), /Você pode pedir outro link em \d+ s\./);
  find(tree, 'button', 'Voltar para entrar').props.onClick();
  assert.ok(content(l.render()).includes('Entre na sua conta'));
});

test('recuperação: limite/e-mail não autorizado viram a confirmação neutra; só rede vira erro', async () => {
  for (const [erro, esperado, papel] of [
    [{ status: 429, code: 'over_email_send_rate_limit', message: 'For security purposes, you can only request this after 2 seconds.' }, MENSAGEM_RECUPERACAO_NEUTRA, 'status'],
    [{ status: 400, code: 'email_address_not_authorized', message: 'not authorized' }, MENSAGEM_RECUPERACAO_NEUTRA, 'status'],
    [{ name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 }, 'Não foi possível falar com o servidor de login agora. Tente novamente em instantes.', 'alert'],
  ]) {
    const l = login({ reset: async () => ({ data: null, error: erro }) });
    let tree = l.render();
    find(tree, 'button', 'Esqueci minha senha').props.onClick(); tree = l.render();
    digitarEmail(tree, 'alguem@empresa.com'); tree = l.render();
    await find(tree, 'Botao', 'Enviar link de recuperação').props.onClick();
    tree = l.render();
    const msg = nodes(tree).find((n) => n.type === 'p' && n.props.role === papel);
    assert.ok(msg && content(msg) === esperado, `${erro.code || erro.name}: ${content(msg || '')}`);
  }
});

test('link de recuperação expirado abre o pedido de novo link com a explicação', () => {
  const l = login({ retorno: { tipo: null, temTokens: false, erro: { erro: 'access_denied', codigo: 'otp_expired', descricao: 'Email link is invalid or has expired' } } });
  const tree = l.render();
  assert.ok(content(tree).includes('Recuperar acesso'));
  assert.ok(content(find(tree, 'p', 'expirou')).includes('Este link expirou ou já foi usado. Peça um novo link abaixo.'));
});

test('depois da troca de senha o login mostra "Senha alterada" uma única vez', () => {
  const sessao = armazenamento({ [AVISO_LOGIN_CHAVE]: 'senha_alterada' });
  const l = login({ sessao });
  const tree = l.render();
  assert.ok(content(tree).includes('Senha alterada. Entre com a nova senha.'));
  assert.equal(sessao.getItem(AVISO_LOGIN_CHAVE), null, 'aviso consumido');
});

test('Google desligado no Supabase: avisa e não sai do app; ligado: redireciona com o redirect seguro', async () => {
  const desligado = login({ provedor: 'inativo' });
  let tree = desligado.render();
  await find(tree, 'Botao', 'Entrar com Google').props.onClick();
  tree = desligado.render();
  assert.equal(desligado.chamadas.oauth.length, 0);
  assert.ok(content(tree).includes('O login com Google ainda não está disponível.'));

  const ligado = login({ provedor: 'ativo' });
  tree = ligado.render();
  await find(tree, 'Botao', 'Entrar com Google').props.onClick();
  tree = ligado.render();
  assert.equal(ligado.chamadas.oauth.length, 1);
  assert.equal(ligado.chamadas.oauth[0].provider, 'google');
  assert.equal(ligado.chamadas.oauth[0].options.redirectTo, 'https://ziistec.com/');
  assert.ok(content(tree).includes('Aguarde…'), 'continua ocupado enquanto o navegador vai para o Google');
});

test('login: senha inválida em português; falha de rede online não diz "sem internet"', async () => {
  for (const [erro, online, esperado] of [
    [{ status: 400, code: 'invalid_credentials', message: 'Invalid login credentials' }, true, 'E-mail ou senha incorretos.'],
    [{ name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 }, true, 'Não foi possível falar com o servidor de login agora. Tente novamente em instantes.'],
    [{ name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 }, false, 'Você está sem internet. Verifique a conexão e tente novamente.'],
  ]) {
    const l = login({ entrar: async () => ({ error: erro }), online });
    let tree = l.render();
    digitarEmail(tree, 'dono@empresa.com'); tree = l.render();
    nodes(tree).find((n) => n.type === 'input' && n.props.type === 'password').props.onChange({ target: { value: 'qualquer' } }); tree = l.render();
    await find(tree, 'Botao', 'Entrar').props.onClick();
    assert.ok(content(l.render()).includes(esperado), esperado);
  }
});

// ------------------------------------------------------------------ nova senha
function novaSenha(updateUser) {
  const chamadas = { update: [], concluir: 0, cancelar: [] };
  const h = harness('src/screens/NovaSenha.jsx', {
    '../lib/supabase': { supabase: { auth: { updateUser: async (a) => { chamadas.update.push(a); return updateUser(a); } } } },
    '../lib/authFluxo': authFluxo,
    '../components/ZiisTecBrand': { ZiisTecAppMark: () => null },
  }, { navigator: { onLine: true } });
  const props = { aoConcluir: async () => { chamadas.concluir += 1; }, aoCancelar: (a) => { chamadas.cancelar.push(a); } };
  return { render: () => h.render(h.exports.default, props), chamadas };
}
const preencher = (n, tree, senha, confirmacao) => {
  const campos = nodes(tree).filter((x) => x.type === 'input' && x.props.autoComplete === 'new-password');
  campos[0].props.onChange({ target: { value: senha } }); tree = n.render();
  nodes(tree).filter((x) => x.type === 'input' && x.props.autoComplete === 'new-password')[1].props.onChange({ target: { value: confirmacao } });
  return n.render();
};

test('nova senha: valida antes de enviar, salva e encerra; link vencido oferece pedir outro', async () => {
  const ok = novaSenha(async () => ({ data: {}, error: null }));
  let tree = preencher(ok, ok.render(), 'senha-nova-123', 'senha-nova-124');
  await find(tree, 'button', 'Salvar nova senha').props.onClick();
  tree = ok.render();
  assert.equal(ok.chamadas.update.length, 0, 'confirmação diferente não chega ao servidor');
  assert.ok(content(tree).includes('As duas senhas precisam ser iguais.'));
  tree = preencher(ok, tree, 'senha-nova-123', 'senha-nova-123');
  await find(tree, 'button', 'Salvar nova senha').props.onClick();
  assert.deepEqual({ ...ok.chamadas.update[0] }, { password: 'senha-nova-123' });
  assert.equal(ok.chamadas.concluir, 1);

  const vencido = novaSenha(async () => ({ data: null, error: { name: 'AuthSessionMissingError', message: 'Auth session missing!', status: 400 } }));
  tree = preencher(vencido, vencido.render(), 'senha-nova-123', 'senha-nova-123');
  await find(tree, 'button', 'Salvar nova senha').props.onClick();
  tree = vencido.render();
  assert.ok(content(tree).includes('Seu link de recuperação expirou.'));
  find(tree, 'button', 'Pedir um novo link').props.onClick();
  assert.equal(vencido.chamadas.cancelar.length, 1);
  assert.equal(vencido.chamadas.concluir, 0);
});

// ------------------------------------------------------------------ sessão
function sessaoHarness({ retorno = { tipo: null, temTokens: false, erro: null }, sessaoInicial = null, getSession, local = armazenamento(), sessionStorage = armazenamento() } = {}) {
  let listener = null; const signOut = [];
  const vazio = { select() { return this; }, eq() { return this; }, update() { return this; }, maybeSingle: async () => ({ data: null, error: null }) };
  const supabase = { auth: {
    getSession: getSession || (async () => ({ data: { session: sessaoInicial } })),
    onAuthStateChange(cb) { listener = cb; return { data: { subscription: { unsubscribe() {} } } }; },
    async signOut(o) { signOut.push(o); listener?.('SIGNED_OUT', null); return { error: null }; },
  }, rpc: async () => ({ data: null, error: null }), from: () => vazio };
  const replaces = [];
  const h = harness('src/lib/useSessao.js', {
    './supabase': { supabase, mensagemErro: (e) => String(e?.message || e), retornoAuthInicial: retorno },
    './formDrafts': formDrafts, './authFluxo': authFluxo,
  }, { localStorage: local, window: { sessionStorage, addEventListener() {}, removeEventListener() {}, history: { replaceState: (_s, _t, u) => replaces.push(u) } },
    document: { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' }, navigator: { onLine: true } });
  return { render: () => h.render(h.exports.useSessao), signOut, emitir: (e, s) => listener?.(e, s), local, sessionStorage, replaces };
}

test('restauração: carregando até o Auth responder; getSession com erro não prende a tela', async () => {
  const normal = sessaoHarness({ sessaoInicial: { user: { id: 'u1' } } });
  assert.equal(normal.render().carregando, true, 'sem tela de login enquanto restaura');
  await tick();
  const s = normal.render();
  assert.equal(s.carregando, false);
  assert.equal(s.sessaoAuth.user.id, 'u1');
  const quebrado = sessaoHarness({ getSession: async () => { throw new Error('storage indisponível'); } });
  quebrado.render(); await tick(); await tick();
  const q = quebrado.render();
  assert.equal(q.carregando, false);
  assert.equal(q.sessaoAuth, null);
});

test('link de recuperação: tela de nova senha desde a carga e mesmo depois de recarregar a página', async () => {
  const doLink = sessaoHarness({ retorno: { tipo: 'recovery', temTokens: true, erro: null }, sessaoInicial: { user: { id: 'u1' } } });
  assert.equal(doLink.render().recuperandoSenha, true);
  const evento = sessaoHarness({ sessaoInicial: { user: { id: 'u1' } } });
  evento.render(); await tick();
  evento.emitir('PASSWORD_RECOVERY', { user: { id: 'u1' } });
  assert.equal(evento.render().recuperandoSenha, true);
  assert.equal(evento.sessionStorage.getItem(RECUPERACAO_CHAVE), '1');
  const recarregada = sessaoHarness({ sessaoInicial: { user: { id: 'u1' } }, sessionStorage: evento.sessionStorage });
  assert.equal(recarregada.render().recuperandoSenha, true, 'o recarregamento não pula a troca de senha');
});

test('concluir a recuperação revoga TODAS as sessões e avisa o login; cancelar sai só daqui e pede novo link', async () => {
  const fim = sessaoHarness({ retorno: { tipo: 'recovery', temTokens: true, erro: null }, sessaoInicial: { user: { id: 'u1' } } });
  fim.render(); await tick();
  await fim.render().finalizarRecuperacaoSenha();
  assert.equal(fim.signOut[0]?.scope, 'global');
  assert.equal(fim.sessionStorage.getItem(AVISO_LOGIN_CHAVE), 'senha_alterada');
  assert.equal(fim.sessionStorage.getItem(RECUPERACAO_CHAVE), null);
  const s = fim.render();
  assert.equal(s.recuperandoSenha, false); assert.equal(s.sessaoAuth, null);
  assert.deepEqual(fim.replaces, ['/']);

  const cancela = sessaoHarness({ retorno: { tipo: 'recovery', temTokens: true, erro: null }, sessaoInicial: { user: { id: 'u1' } } });
  cancela.render(); await tick();
  await cancela.render().cancelarRecuperacaoSenha();
  assert.equal(cancela.signOut[0]?.scope, 'local');
  assert.equal(cancela.sessionStorage.getItem(AVISO_LOGIN_CHAVE), 'pedir_novo_link');
});

test('sair: só este aparelho, limpa empresa/rascunhos/caches da Central Técnica; saída em outra aba também limpa', async () => {
  const local = armazenamento({ ziistec_empresa_id: 'emp-1', 'ztct:fichas': '["ztct:ficha:emp-1:m1"]', 'ztct:ficha:emp-1:m1': '{}', 'sb-diztevlpbcfqleizswxr-auth-token': '{}', 'preferencia-rota': 'waze' });
  const s1 = sessaoHarness({ sessaoInicial: { user: { id: 'u1' } }, local });
  s1.render(); await tick();
  // Rascunho real de formulário (formDrafts usa o sessionStorage global): sair precisa apagá-lo.
  const rascunhos = armazenamento();
  const sessionStorageAnterior = globalThis.sessionStorage;
  globalThis.sessionStorage = rascunhos;
  try {
    formDrafts.setDraftScope({ userId: 'e2e00000-0000-4000-8000-0000000000d1', companyId: 'e2e00000-0000-4000-8000-00000000c0a1' });
    formDrafts.writeDraft('cliente-novo', { nome: 'Cliente em rascunho' });
    assert.ok([...rascunhos.m.keys()].some((k) => k.startsWith('zt:draft:')), 'rascunho gravado');
    await s1.render().sair();
    assert.equal([...rascunhos.m.keys()].filter((k) => k.startsWith('zt:draft:')).length, 0, 'sair apagou os rascunhos');
  } finally {
    formDrafts.setDraftScope(null);
    if (sessionStorageAnterior === undefined) delete globalThis.sessionStorage; else globalThis.sessionStorage = sessionStorageAnterior;
  }
  assert.equal(s1.signOut[0]?.scope, 'local');
  assert.deepEqual([...local.m.keys()].sort(), ['preferencia-rota', 'sb-diztevlpbcfqleizswxr-auth-token'], 'o token do Auth é removido pelo próprio Supabase no signOut');
  assert.equal(s1.render().sessaoAuth, null);

  const outraAba = sessaoHarness({ sessaoInicial: { user: { id: 'u1' } } });
  outraAba.render(); await tick();
  outraAba.emitir('SIGNED_OUT', null);
  const s = outraAba.render();
  assert.equal(s.sessaoAuth, null); assert.equal(s.perfil, null); assert.equal(s.empresaId, null);
});

test('App passa o cancelamento da recuperação para a tela de nova senha', () => {
  assert.match(read('src/screens/NovaSenha.jsx'), /<ZiisTecAppMark\b/, 'marca oficial visível no fundo claro');
  assert.doesNotMatch(read('src/screens/NovaSenha.jsx'), /<ZiisTecLogo\b/);
  assert.match(read('src/App.jsx'), /<NovaSenha aoConcluir=\{s\.finalizarRecuperacaoSenha\} aoCancelar=\{s\.cancelarRecuperacaoSenha\} \/>/);
});
