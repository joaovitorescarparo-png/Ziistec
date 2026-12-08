import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, content, find, nodes, read, tick } from './support/react-harness.mjs';
import * as display from '../../src/lib/subscriptionDisplay.js';
import * as dates from '../../src/lib/dates.js';

/*
  Primeiros 10 clientes pagantes: o administrador da plataforma (MFA) acompanha empresas e assinaturas e faz a
  cobrança manual (sem gateway) pelas RPCs auditadas: renovação/pagamento (0098), status (0059) e plano/valor (0118).
  O painel não lê dado de negócio das empresas.
*/

// Dias contados do dia comercial (Brasília), o mesmo que o painel e o banco usam (0120).
const dias = (n) => dates.addDiasISO(dates.hojeComercialISO(), n);
const empresa = (id, nome, status, fim, extra = {}) => ({
  id, nome, responsavel: `Dono ${nome}`, email: `${id}@exemplo.invalid`, telefone: '', criadaEm: '2026-11-01', ultimoAcesso: '2026-12-01',
  usuarios: 2, proprietarios: 1, tecnicos: 1, uso: { pdfsHoje: 3, pdfs30: 40, ia30: 0 },
  assinatura: { id: `s-${id}`, status, valor: 79.9, plano: 'Profissional', inicio: '2026-11-01', fim }, ...extra,
});
const BASE = [
  empresa('a', 'Ar Frio', 'ativa', dias(20)),
  empresa('b', 'Bem Gelado', 'trial', dias(5)),
  empresa('c', 'Clima Certo', 'pendente', dias(-3)),
  empresa('d', 'Doce Brisa', 'suspensa', dias(-10)),
  empresa('e', 'Eco Vento', 'cancelada', dias(30)),
];

function painel({ dados = { empresas: BASE, auditoria: [], usoDisponivel: true, usoMotivo: null } } = {}) {
  const h = harness('src/screens/PlatformAdmin.jsx', {
    '../lib/platformApi': { carregarPlataformaDB: async () => dados, mudarStatusPlataformaDB: async () => {}, renovarAssinaturaDB: async () => {}, definirPlanoDB: async () => {}, cancelarAssinaturaPlataformaDB: async () => {}, funcaoAusente: () => false },
    '../lib/supabase': { mensagemErro: (e) => String(e?.message || e) },
    '../lib/dates': dates,
    './PlatformBetaInvites': { default: () => null },
  });
  return { render: () => h.render(h.exports.default, { perfil: { email: 'admin@exemplo.invalid' }, sair() {} }) };
}

test('painel: totais por situação, inadimplentes, validade e uso; filtros por situação', async () => {
  const p = painel();
  p.render(); await tick();
  let tree = p.render();
  const texto = content(tree);
  for (const [k, v] of [['Empresas', '5'], ['Ativas', '1'], ['Em trial', '1'], ['Pagamento pendente', '1'], ['Suspensas', '2']]) {
    const card = nodes(tree).find((n) => n.type === 'div' && content(n) === `${k}${v}`);
    assert.ok(card, `${k}: ${v}`);
  }
  assert.ok(texto.includes('R$'), 'MRR em reais');
  assert.match(texto, /Válida até \d{2}\/\d{2}\/\d{4} \(20 dias\)/);
  assert.match(texto, /Venceu em \d{2}\/\d{2}\/\d{4} \(há 3 dias\)/);
  assert.ok(texto.includes('1 proprietário · 1 técnico'));
  assert.ok(texto.includes('PDFs: 3 nas últimas 24 h (limite 300/dia por usuário) · 40 em 30 dias'));
  assert.ok(texto.includes('Profissional · R$'));
  find(tree, 'button', 'Pagamento pendente').props.onClick();
  tree = p.render();
  assert.ok(content(tree).includes('Clima Certo') && !content(tree).includes('Ar Frio'), 'filtro de inadimplentes');
  find(tree, 'button', 'Suspensas e canceladas').props.onClick();
  tree = p.render();
  assert.ok(content(tree).includes('Doce Brisa') && content(tree).includes('Eco Vento') && !content(tree).includes('Clima Certo'));
});

test('sem a migration 0118 o painel avisa sobre o uso e continua funcionando', async () => {
  const p = painel({ dados: { empresas: BASE.map((e) => ({ ...e, uso: null })), auditoria: [], usoDisponivel: false, usoMotivo: 'migration' } });
  p.render(); await tick();
  const texto = content(p.render());
  assert.ok(texto.includes('Uso de PDF e IA aparece depois que a migration 0118 for aplicada neste banco.'));
  assert.ok(texto.includes('Ar Frio'));
});

test('auditoria legível: ação, empresa e resumo com motivo', async () => {
  const auditoria = [
    { id: 'l1', company_id: 'a', action: 'subscription_plan_changed', created_at: '2026-12-01T10:00:00Z', before_data: { plan: 'Profissional', amount: 79.9 }, after_data: { plan: 'Fundador', amount: 49.9, reason: 'preço de fundador' } },
    { id: 'l2', company_id: 'c', action: 'subscription_renewed', created_at: '2026-12-01T11:00:00Z', before_data: { status: 'past_due', current_period_end: '2026-11-28' }, after_data: { status: 'active', current_period_end: '2026-12-31', reason: 'Pix recebido' } },
  ];
  const p = painel({ dados: { empresas: BASE, auditoria, usoDisponivel: true } });
  p.render(); await tick();
  const texto = content(p.render());
  assert.ok(texto.includes('Plano e valor') && texto.includes('Ar Frio'));
  assert.match(texto, /Profissional R\$\s?79,90 → Fundador R\$\s?49,90 · motivo: preço de fundador/);
  // A renovação registra período; não é rotulada como pagamento (V1.1).
  assert.ok(texto.includes('Renovação registrada') && texto.includes('Clima Certo'));
  assert.doesNotMatch(texto, /Renovação ou pagamento/);
  assert.match(texto, /Pagamento pendente → Ativa, vencimento 28\/11\/2026 → 31\/12\/2026 · motivo: Pix recebido/);
});

// ------------------------------------------------------------------ situação efetiva (vencida sem refresh)
// O banco só grava past_due/suspended quando alguém da empresa abre o app (refresh preguiçoso), mas o gate de
// escrita já bloqueia pelo período. Homologação (08/12/2026): cliente que parou de pagar e não abriu o app aparecia
// "Ativa", entrava no MRR e sumia do filtro "Pagamento pendente". O painel usa a mesma regra do refresh, sem gravar.
test('situação efetiva: active vencida = pendente; trial vencido = suspensa; o dia do vencimento ainda vale', () => {
  const h = '2026-12-08';
  assert.equal(display.statusEfetivoAssinatura('active', '2026-12-07', h), 'past_due');
  assert.equal(display.statusEfetivoAssinatura('trial', '2026-12-07', h), 'suspended');
  assert.equal(display.statusEfetivoAssinatura('active', '2026-12-08', h), 'active');
  assert.equal(display.statusEfetivoAssinatura('trial', '2026-12-22', h), 'trial');
  assert.equal(display.statusEfetivoAssinatura('active', null, h), 'active', 'sem vencimento definido não vence');
  for (const st of ['past_due', 'suspended', 'canceled']) assert.equal(display.statusEfetivoAssinatura(st, '2026-01-01', h), st);
});

function supabaseFalso(tabelas) {
  const consulta = (linhas) => { const q = { select: () => q, order: () => q, eq: () => q, limit: () => q, then: (ok, falha) => Promise.resolve({ data: linhas, error: null }).then(ok, falha) }; return q; };
  return { from: (t) => consulta(tabelas[t] || []), rpc: async () => ({ data: [], error: null }) };
}

test('painel: assinatura vencida que ninguém abriu sai de Ativas e do MRR e entra em Pagamento pendente', async () => {
  const sub = (id, status, fim) => ({ id: `s-${id}`, company_id: id, status, amount: 79.9, plan: 'ZiisTec Mensal', current_period_start: dias(-31), current_period_end: fim, created_at: '2026-11-01T12:00:00Z' });
  const fake = supabaseFalso({
    companies: ['paga', 'vencida', 'hoje', 'teste-acabou'].map((id) => ({ id, name: id, created_at: '2026-11-01T12:00:00Z' })),
    subscriptions: [sub('paga', 'active', dias(20)), sub('vencida', 'active', dias(-1)), sub('hoje', 'active', dias(0)), sub('teste-acabou', 'trial', dias(-2))],
  });
  const api = harness('src/lib/platformApi.js', { './supabase': { supabase: fake }, './subscriptionDisplay': display, './dates': dates }).exports;
  const dados = await api.carregarPlataformaDB();
  const st = Object.fromEntries(dados.empresas.map((e) => [e.id, e.assinatura.status]));
  assert.deepEqual(st, { paga: 'ativa', vencida: 'pendente', hoje: 'ativa', 'teste-acabou': 'suspensa' });

  const h = harness('src/screens/PlatformAdmin.jsx', {
    '../lib/platformApi': { ...api, carregarPlataformaDB: async () => dados },
    '../lib/supabase': { mensagemErro: (e) => String(e?.message || e) },
    '../lib/dates': dates,
    './PlatformBetaInvites': { default: () => null },
  });
  const render = () => h.render(h.exports.default, { perfil: { email: 'admin@exemplo.invalid' }, sair() {} });
  render(); await tick();
  let tree = render();
  for (const [k, v] of [['Ativas', '2'], ['Pagamento pendente', '1'], ['Suspensas', '1']]) {
    assert.ok(nodes(tree).find((n) => n.type === 'div' && content(n) === `${k}${v}`), `${k}: ${v}`);
  }
  const mrr = nodes(tree).find((n) => n.type === 'div' && content(n).startsWith('Receita mensal contratada'));
  assert.match(content(mrr), /R\$\s?159,80$/, 'MRR só das duas ativas dentro do período');
  find(tree, 'button', 'Pagamento pendente').props.onClick();
  tree = render();
  assert.ok(content(tree).includes('vencida') && !content(tree).includes('paga'), 'a vencida aparece para cobrança');
});

test('auditoria: convites e mudança de status em português, sem placeholder de empresa', async () => {
  const auditoria = [
    { id: 'c1', company_id: null, action: 'beta_invite_created', created_at: '2026-12-08T00:36:27Z', before_data: null, after_data: { email: 'novo@exemplo.invalid', expires_at: '2026-12-15T12:00:00Z' } },
    { id: 'c2', company_id: null, action: 'beta_invite_revoked', created_at: '2026-12-08T00:36:28Z', before_data: { email: 'saiu@exemplo.invalid', status: 'pending' }, after_data: { status: 'revoked' } },
    { id: 's1', company_id: 'a', action: 'subscription_status_changed', created_at: '2026-12-08T00:37:00Z', before_data: { status: 'active' }, after_data: { status: 'suspended' } },
  ];
  const p = painel({ dados: { empresas: BASE, auditoria, usoDisponivel: true } });
  p.render(); await tick();
  const texto = content(p.render());
  assert.ok(texto.includes('Convite criado · Convites') && texto.includes('novo@exemplo.invalid · válido até 15/12/2026'));
  assert.ok(texto.includes('Convite revogado · Convites') && texto.includes('saiu@exemplo.invalid'));
  assert.ok(texto.includes('Ativa → Suspensa'));
  assert.doesNotMatch(texto, /beta_invite_|active → suspended| · empresa · /);
});

test('datas do painel no fuso local: cadastro e último acesso não avançam um dia depois das 21h', async () => {
  const fake = supabaseFalso({
    companies: [{ id: 'x', name: 'X', created_at: '2026-12-08T00:36:00Z' }],
    subscriptions: [{ id: 's', company_id: 'x', status: 'trial', amount: 79.9, plan: 'Profissional', current_period_start: '2026-12-07', current_period_end: '2026-12-21', created_at: '2026-12-08T00:36:00Z' }],
  });
  const api = harness('src/lib/platformApi.js', { './supabase': { supabase: fake }, './subscriptionDisplay': display, './dates': dates }).exports;
  const [e] = (await api.carregarPlataformaDB()).empresas;
  assert.equal(e.criadaEm, dates.dataLocalISO(new Date('2026-12-08T00:36:00Z')));
  assert.doesNotMatch(read('src/lib/platformApi.js'), /\.slice\(0,10\)/, 'nada de cortar timestamp UTC como data');
});

// ------------------------------------------------------------------ gerenciar assinatura
function gerenciar(emp, api = {}) {
  const chamadas = { renovar: [], plano: [], status: [], cancelar: [], recarregar: 0 };
  const h = harness('src/screens/PlatformAdmin.jsx', {
    '../lib/platformApi': {
      carregarPlataformaDB: async () => ({ empresas: [], auditoria: [] }),
      renovarAssinaturaDB: async (...a) => { chamadas.renovar.push(a); if (api.renovar) return api.renovar(...a); },
      definirPlanoDB: async (...a) => { chamadas.plano.push(a); if (api.plano) return api.plano(...a); },
      mudarStatusPlataformaDB: async (...a) => { chamadas.status.push(a); },
      cancelarAssinaturaPlataformaDB: async (...a) => { chamadas.cancelar.push(a); if (api.cancelar) return api.cancelar(...a); },
      funcaoAusente: (e) => e?.code === 'PGRST202',
    },
    '../lib/supabase': { mensagemErro: (e) => String(e?.message || e) },
    '../lib/dates': dates,
    './PlatformBetaInvites': { default: () => null },
  });
  const props = { empresa: emp, aoSalvar: async () => { chamadas.recarregar += 1; } };
  return { render: () => h.render(h.exports.GerenciarAssinatura, props), chamadas };
}
const preencher = (tree, placeholder, valor) => nodes(tree).find((n) => n.type === 'input' && String(n.props.placeholder || '').startsWith(placeholder)).props.onChange({ target: { value: valor } });

test('registrar renovação: novo vencimento, situação ativa e motivo obrigatório; recarrega o painel', async () => {
  const g = gerenciar(empresa('c', 'Clima Certo', 'pendente', dias(-3)));
  let tree = g.render();
  const salvar = () => nodes(tree).find((n) => n.type === 'button' && content(n) === 'Salvar renovação');
  assert.equal(salvar().props.disabled, true, 'sem motivo não salva');
  const dataPadrao = nodes(tree).find((n) => n.type === 'input' && n.props.type === 'date').props.value;
  assert.equal(dataPadrao, dias(30), 'vencida: novo período conta de hoje');
  preencher(tree, 'Ex.: mensalidade', 'Pix recebido em 02/12');
  tree = g.render();
  nodes(tree).find((n) => n.type === 'form').props.onSubmit({ preventDefault() {} });
  await tick();
  assert.deepEqual(g.chamadas.renovar, [['c', dias(30), 'active', 'Pix recebido em 02/12']]);
  assert.equal(g.chamadas.recarregar, 1);
  assert.match(content(g.render()), /Renovação registrada: Clima Certo ativa até \d{2}\/\d{2}\/\d{4}\./);
});

test('estender trial: parte do vencimento atual quando ainda vale', () => {
  const g = gerenciar(empresa('b', 'Bem Gelado', 'trial', dias(5)));
  const tree = g.render();
  assert.equal(nodes(tree).find((n) => n.type === 'input' && n.props.type === 'date').props.value, dias(35));
  assert.equal(nodes(tree).find((n) => n.type === 'select').props.value, 'trial');
});

test('plano e valor: envia número e motivo; sem a 0118 explica em vez de quebrar', async () => {
  const g = gerenciar(empresa('a', 'Ar Frio', 'ativa', dias(20)), { plano: async () => { throw { code: 'PGRST202', message: 'Could not find the function' }; } });
  let tree = g.render();
  const campoValor = nodes(tree).find((n) => n.type === 'input' && n.props.inputMode === 'decimal');
  assert.equal(campoValor.props.value, '79,90', 'valor atual no formato brasileiro, como no resto da tela');
  campoValor.props.onChange({ target: { value: '49,90' } });
  tree = g.render();
  preencher(tree, 'Ex.: preço de fundador', 'preço de fundador');
  tree = g.render();
  nodes(tree).filter((n) => n.type === 'form')[1].props.onSubmit({ preventDefault() {} });
  await tick();
  assert.deepEqual(g.chamadas.plano, [['a', 'Profissional', 49.9, 'preço de fundador']]);
  assert.ok(content(g.render()).includes('Este ajuste fica disponível depois que a migration 0118 for aplicada neste banco.'));
});

test('suspender pede confirmação e explica o efeito; suspensa vencida só volta pela renovação', async () => {
  const ativa = gerenciar(empresa('a', 'Ar Frio', 'ativa', dias(20)));
  let tree = ativa.render();
  find(tree, 'button', 'Suspender').props.onClick();
  tree = ativa.render();
  assert.equal(ativa.chamadas.status.length, 0, 'primeiro clique não suspende');
  // O que o cliente vê de fato: a tela de assinatura (o app fica bloqueado), não um modo de leitura.
  assert.ok(content(tree).includes('passam a ver só a tela de assinatura (“Acesso suspenso”)') && content(tree).includes('Nenhum dado é apagado'));
  assert.doesNotMatch(content(tree), /somente leitura/);
  await find(tree, 'button', 'Confirmar suspensão').props.onClick();
  assert.deepEqual(ativa.chamadas.status, [['a', 'suspensa']]);

  // Inadimplente (já vencida): o painel orienta registrar a renovação em vez de suspender.
  const pendente = gerenciar(empresa('c', 'Clima Certo', 'pendente', dias(-3)));
  assert.ok(content(pendente.render()).includes('já está bloqueada com o aviso “Pagamento pendente”. Para cobrar, registre a renovação acima'));
  assert.ok(!content(gerenciar(empresa('a', 'Ar Frio', 'ativa', dias(20))).render()).includes('já venceu'));

  const vencida = gerenciar(empresa('d', 'Doce Brisa', 'suspensa', dias(-10)));
  tree = vencida.render();
  assert.equal(find(tree, 'button', 'Reativar'), undefined);
  assert.ok(content(tree).includes('Período vencido: para reativar, registre a renovação acima'));

  const vigente = gerenciar(empresa('e', 'Eco Vento', 'cancelada', dias(30)));
  tree = vigente.render();
  await find(tree, 'button', 'Reativar').props.onClick();
  assert.deepEqual(vigente.chamadas.status, [['e', 'ativa']]);
});

// ------------------------------------------------------------------ contratos
test('contrato: RPCs auditadas, migration 0118 só para admin com MFA e regressão SQL no gate', () => {
  const api = read('src/lib/platformApi.js');
  for (const rpc of ['zt_platform_renew_subscription', 'zt_platform_set_subscription_plan', 'zt_platform_company_usage', 'zt_platform_set_subscription_status']) {
    assert.match(api, new RegExp(`supabase\\.rpc\\('${rpc}'`), rpc);
  }
  assert.doesNotMatch(api, /from\('(subscriptions|document_usage_events|ai_usage_events)'\)\.(update|insert|delete|upsert)/, 'nada de escrita direta em assinatura ou uso');
  const sql = read('supabase/0118_platform_commercial_admin.sql');
  assert.equal((sql.match(/if not public\.zt_is_platform_admin\(\) then/g) || []).length, 2, 'as duas RPCs exigem admin (com MFA)');
  assert.equal((sql.match(/security definer\nset search_path=''/g) || []).length, 2);
  assert.match(sql, /revoke all on function public\.zt_platform_set_subscription_plan\(uuid,text,numeric,text\) from public, anon;/);
  assert.match(sql, /revoke all on function public\.zt_platform_company_usage\(\) from public, anon;/);
  assert.match(sql, /insert into public\.platform_audit_logs/);
  assert.doesNotMatch(sql.replace(/--[^\n]*/g, ''), /from public\.(clients|quotes|quote_items|work_orders|financial_entries)\b/, 'uso agregado não lê dado de negócio');
  assert.ok(read('scripts/run-sql-rls-ci.sh').includes('supabase/tests/v2_platform_commercial_admin_rollback.sql'));
  const teste = read('supabase/tests/v2_platform_commercial_admin_rollback.sql');
  assert.match(teste, /^begin;/m); assert.match(teste, /^rollback;\s*$/m);
});
