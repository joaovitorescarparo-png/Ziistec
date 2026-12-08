import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { harness, content, find, nodes, read, tick } from './support/react-harness.mjs';
import * as display from '../../src/lib/subscriptionDisplay.js';
import * as dates from '../../src/lib/dates.js';

/*
  ZiisTec Commercial Release V1.1 (aprovada para continuidade técnica em 08/12/2026):
  B1 calendário comercial (0120), B4 aviso ao encurtar, B5 cancelamento auditado + fim do contorno do proprietário
  (0121), B7 projeção da assinatura para o técnico (0122), B8 telefone/WhatsApp, B9 Convites, B10 (parte sem 0119)
  e renovação que não se apresenta como pagamento comprovado.
*/

const ROOT = path.resolve(new URL('../..', import.meta.url).pathname);
const semComentarios = (sql) => sql.replace(/--[^\n]*/g, '');
const dias = (n) => dates.addDiasISO(dates.hojeComercialISO(), n);

// ------------------------------------------------------------------ B1 · frontend no dia comercial
test('B1: hojeComercialISO é o dia de Brasília em qualquer fuso do aparelho (20:59, 21:00, 23:59, 00:00)', () => {
  const script = `
    const { hojeComercialISO, hojeISO } = await import(${JSON.stringify(new URL('../../src/lib/dates.js', import.meta.url).href)});
    console.log(JSON.stringify({
      a2059: hojeComercialISO(new Date('2026-12-07T23:59:59Z')),
      a2100: hojeComercialISO(new Date('2026-12-08T00:00:00Z')),
      a2359: hojeComercialISO(new Date('2026-12-08T02:59:59Z')),
      a0000: hojeComercialISO(new Date('2026-12-08T03:00:00Z')),
      aparelho2100: hojeISO(new Date('2026-12-08T00:00:00Z')),
      invalida: hojeComercialISO('x'),
    }));`;
  for (const tz of ['UTC', 'Asia/Tokyo', 'America/Sao_Paulo', 'America/Los_Angeles']) {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, TZ: tz }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const v = JSON.parse(r.stdout);
    assert.deepEqual({ a2059: v.a2059, a2100: v.a2100, a2359: v.a2359, a0000: v.a0000, invalida: v.invalida },
      { a2059: '2026-12-07', a2100: '2026-12-07', a2359: '2026-12-07', a0000: '2026-12-08', invalida: '' }, tz);
    if (tz === 'UTC') assert.equal(v.aparelho2100, '2026-12-08', 'o dia do aparelho em UTC já virou: por isso a assinatura não usa hojeISO');
  }
});

test('B1: tela do proprietário, painel e situação efetiva usam o dia comercial por padrão', () => {
  const sub = read('src/lib/subscriptionDisplay.js');
  for (const fn of ['diasRestantes(fim', 'statusEfetivoAssinatura(status, fim', 'resumoAssinatura(assinatura']) {
    assert.match(sub, new RegExp(`export function ${fn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^)]*hoje = hojeComercialISO\\(\\)\\)`), fn);
  }
  assert.equal(display.hojeISO, dates.hojeISO, 'hojeISO continua sendo uma implementação só');
  assert.match(read('src/lib/platformApi.js'), /statusEfetivoAssinatura\(s\.status,s\.current_period_end,hojeComercialISO\(\)\)/);
  assert.match(read('src/screens/PlatformAdmin.jsx'), /const hoje=\(\)=>hojeComercialISO\(\);/);
  // Último dia de validade: liberado o dia inteiro; o dia seguinte bloqueia.
  assert.equal(display.resumoAssinatura({ status: 'active', fim: '2026-12-07' }, '2026-12-07').bloqueado, false);
  assert.equal(display.resumoAssinatura({ status: 'active', fim: '2026-12-07' }, '2026-12-08').bloqueado, true);
  assert.equal(display.resumoAssinatura({ status: 'trial', fim: '2026-12-07' }, '2026-12-07').destaque, 'Último dia de teste');
});

// ------------------------------------------------------------------ painel: B4, B5, B8, B10 e redação
function gerenciar(emp, api = {}) {
  const chamadas = { renovar: [], cancelar: [], status: [], recarregar: 0 };
  const h = harness('src/screens/PlatformAdmin.jsx', {
    '../lib/platformApi': {
      carregarPlataformaDB: async () => ({ empresas: [], auditoria: [] }),
      renovarAssinaturaDB: async (...a) => { chamadas.renovar.push(a); },
      definirPlanoDB: async () => {},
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
const emp = (status, fim, extra = {}) => ({ id: 'js', nome: 'Empresa Teste', responsavel: 'Dono', email: 'dono@exemplo.invalid',
  telefone: '', whatsapp: '', criadaEm: '2026-11-01', ultimoAcesso: null, usuarios: 1, proprietarios: 1, tecnicos: 0, uso: null,
  assinatura: { id: 's', status, valor: 79.9, plano: 'Profissional', inicio: '2026-11-01', fim }, ...extra });
const motivo = (tree, prefixo, valor) => nodes(tree).find((n) => n.type === 'input' && String(n.props.placeholder || '').startsWith(prefixo)).props.onChange({ target: { value: valor } });
const dataInput = (tree) => nodes(tree).find((n) => n.type === 'input' && n.props.type === 'date');

test('B4: novo vencimento antes do atual avisa quantos dias se perdem e só salva com confirmação explícita', async () => {
  const g = gerenciar(emp('ativa', dias(55)));
  let tree = g.render();
  assert.equal(dataInput(tree).props.value, dias(85), 'padrão estende a partir do vencimento atual');
  assert.doesNotMatch(content(tree), /anterior ao atual/, 'estender não avisa');
  dataInput(tree).props.onChange({ target: { value: dias(5) } });
  motivo(tree, 'Ex.: mensalidade', 'Correção do vencimento');
  tree = g.render();
  assert.match(content(tree), /é anterior ao atual \(\d{2}\/\d{2}\/\d{4}\): a empresa perde 50 dias do período já concedido/);
  const botao = () => nodes(g.render()).find((n) => n.type === 'button' && n.props.type === 'submit' && /Encurtar período|Salvar renovação/.test(content(n)));
  assert.equal(content(botao()), 'Encurtar período');
  assert.equal(botao().props.disabled, true, 'sem confirmação não salva');
  nodes(tree).find((n) => n.type === 'form').props.onSubmit({ preventDefault() {} });
  await tick();
  assert.equal(g.chamadas.renovar.length, 0, 'submit sem confirmação não chama a RPC');
  nodes(g.render()).find((n) => n.type === 'input' && n.props.type === 'checkbox').props.onChange({ target: { checked: true } });
  assert.equal(botao().props.disabled, false);
  nodes(g.render()).find((n) => n.type === 'form').props.onSubmit({ preventDefault() {} });
  await tick();
  assert.deepEqual(g.chamadas.renovar, [['js', dias(5), 'active', 'Correção do vencimento']]);
  // Vencida: o novo período recomeça hoje, então não há o que encurtar.
  assert.doesNotMatch(content(gerenciar(emp('pendente', dias(-3))).render()), /anterior ao atual/);
});

test('B5: cancelar pede confirmação e motivo; preserva dados; sem a 0121 explica em vez de quebrar', async () => {
  const g = gerenciar(emp('ativa', dias(20)));
  let tree = g.render();
  find(tree, 'button', 'Cancelar assinatura').props.onClick();
  tree = g.render();
  assert.equal(g.chamadas.cancelar.length, 0, 'primeiro clique não cancela');
  const texto = content(tree);
  assert.ok(texto.includes('Clientes, documentos, financeiro e histórico ficam preservados') && texto.includes('Só a ZiisTec reativa'));
  const confirmar = () => find(g.render(), 'button', 'Confirmar cancelamento');
  assert.equal(confirmar().props.disabled, true, 'sem motivo não cancela');
  motivo(tree, 'Ex.: cliente pediu', 'ab');
  assert.equal(confirmar().props.disabled, true, 'motivo curto não cancela');
  motivo(g.render(), 'Ex.: cliente pediu', ' Cliente pediu encerramento ');
  assert.equal(confirmar().props.disabled, false);
  nodes(g.render()).find((n) => n.type === 'form' && n.props['aria-label'] === 'Confirmar cancelamento').props.onSubmit({ preventDefault() {} });
  await tick();
  assert.deepEqual(g.chamadas.cancelar, [['js', 'Cliente pediu encerramento']]);
  assert.equal(g.chamadas.recarregar, 1);
  assert.ok(content(g.render()).includes('Assinatura de Empresa Teste cancelada. Dados preservados.'));

  const semMigration = gerenciar(emp('ativa', dias(20)), { cancelar: async () => { throw { code: 'PGRST202', message: 'Could not find the function' }; } });
  find(semMigration.render(), 'button', 'Cancelar assinatura').props.onClick();
  motivo(semMigration.render(), 'Ex.: cliente pediu', 'Encerramento');
  nodes(semMigration.render()).find((n) => n.type === 'form' && n.props['aria-label'] === 'Confirmar cancelamento').props.onSubmit({ preventDefault() {} });
  await tick();
  assert.ok(content(semMigration.render()).includes('Este ajuste fica disponível depois que a migration 0121 for aplicada neste banco.'));

  assert.equal(find(gerenciar(emp('cancelada', dias(20))).render(), 'button', 'Cancelar assinatura'), undefined, 'cancelada não mostra cancelar de novo');
});

function painel(empresas, auditoria = []) {
  const h = harness('src/screens/PlatformAdmin.jsx', {
    '../lib/platformApi': { carregarPlataformaDB: async () => ({ empresas, auditoria, usoDisponivel: true }), funcaoAusente: () => false },
    '../lib/supabase': { mensagemErro: (e) => String(e?.message || e) },
    '../lib/dates': dates,
    './PlatformBetaInvites': { default: () => null },
  });
  return () => h.render(h.exports.default, { perfil: { email: 'admin@exemplo.invalid' }, sair() {} });
}

test('B8: telefone e WhatsApp comerciais com link; número sem DDI ganha 55; sem cadastro avisa', async () => {
  const render = painel([
    emp('ativa', dias(20), { id: 'a', nome: 'Com contato', telefone: '(11) 3333-4444', whatsapp: '(11) 98888-7777' }),
    emp('trial', dias(5), { id: 'b', nome: 'Sem contato' }),
  ]);
  render(); await tick();
  const tree = render();
  const links = nodes(tree).filter((n) => n.type === 'a').map((n) => [content(n), n.props.href, n.props.rel || '']);
  assert.deepEqual(links, [['Tel. (11) 3333-4444', 'tel:+551133334444', ''], ['WhatsApp (11) 98888-7777', 'https://wa.me/5511988887777', 'noopener noreferrer']]);
  assert.ok(content(tree).includes('Sem telefone ou WhatsApp cadastrado'));
  const api = read('src/lib/platformApi.js');
  assert.match(api, /select\('id,name,trade_name,owner_name,email,phone,whatsapp,created_at'\)/);
  assert.match(api, /whatsapp:c\.whatsapp\|\|''/);
});

test('B10 e redação: trial fora da receita; receita é "contratada", renovação não é pagamento; auditoria V1.1 legível', async () => {
  const auditoria = [
    { id: 'r1', company_id: 'a', action: 'subscription_renewed', created_at: '2026-12-04T23:20:08Z',
      before_data: { status: 'trial', current_period_end: '2027-01-31' }, after_data: { status: 'active', current_period_end: '2026-12-12', reason: 'pix recebido 04/12/2026' } },
    { id: 'c1', company_id: 'a', action: 'subscription_canceled', created_at: '2026-12-08T10:00:00Z',
      before_data: { status: 'active' }, after_data: { status: 'canceled', reason: 'Cliente pediu encerramento' } },
    { id: 'o1', company_id: 'b', action: 'subscription_canceled_by_owner', created_at: '2026-12-08T10:01:00Z', before_data: { status: 'trial' }, after_data: { status: 'canceled' } },
    { id: 'o2', company_id: 'b', action: 'subscription_reactivated_by_owner', created_at: '2026-12-08T10:02:00Z', before_data: { status: 'canceled' }, after_data: { status: 'trial' } },
  ];
  const render = painel([emp('ativa', dias(20), { id: 'a', nome: 'Assinante' }), emp('trial', dias(5), { id: 'b', nome: 'Em teste' })], auditoria);
  render(); await tick();
  const tree = render();
  const texto = content(tree);
  const card = (k) => nodes(tree).find((n) => n.type === 'div' && content(n).startsWith(k));
  assert.match(content(card('Receita mensal contratada')), /R\$\s?79,90$/, 'só a ativa soma; trial nunca entra');
  assert.ok(texto.includes('não confirma recebimento'));
  assert.doesNotMatch(texto, /MRR ativo|Renovação ou pagamento|pagamento recebido/i);
  assert.match(texto, /Renovação registrada · Assinante/);
  assert.match(texto, /Trial → Ativa, vencimento 31\/01\/2027 → 12\/12\/2026 \(período encurtado\) · motivo: pix recebido 04\/12\/2026/);
  assert.match(texto, /Cancelamento pela ZiisTec · Assinante/);
  assert.match(texto, /Ativa → Cancelada · dados preservados · motivo: Cliente pediu encerramento/);
  assert.match(texto, /Cancelamento pelo cliente · Em teste/);
  assert.match(texto, /Reativação pelo cliente · Em teste/);
  const fonte = read('src/screens/PlatformAdmin.jsx');
  assert.doesNotMatch(fonte, /pagamento recebido|Registrar pagamento/i);
  assert.match(fonte, /<option value="active">Ativa \(assinatura contratada\)<\/option>/);
});

// ------------------------------------------------------------------ B9 · Convites
test('B9: aba Convites com contagem e filtro por situação', async () => {
  const rows = [
    { id: 'i1', email: 'usou@a.com', status: 'used', created_at: '2026-12-01T10:00:00Z', expires_at: '2026-12-08T10:00:00Z', used_at: '2026-12-01T12:00:00Z' },
    { id: 'i2', email: 'pendente@b.com', status: 'pending', created_at: '2026-12-07T10:00:00Z', expires_at: '2026-12-14T10:00:00Z' },
    { id: 'i3', email: 'pendente2@b.com', status: 'pending', created_at: '2026-12-07T10:00:00Z', expires_at: '2026-12-14T10:00:00Z' },
    { id: 'i4', email: 'velho@c.com', status: 'expired', created_at: '2026-11-01T10:00:00Z', expires_at: '2026-11-08T10:00:00Z' },
  ];
  const h = harness('src/screens/PlatformBetaInvites.jsx', {
    '../lib/platformApi': { listarConvitesBetaDB: async () => rows, revogarConviteBetaDB: async () => ({}), criarConviteBetaDB: async () => ({}) },
    '../lib/supabase': { mensagemErro: (e) => String(e?.message || e) }, '../lib/subscriptionDisplay': display,
    '../lib/authRedirect': { redirectAuthAtual: () => 'https://ziistec.com/' },
  });
  h.render(h.exports.default); await tick();
  let tree = h.render(h.exports.default);
  assert.ok(content(tree).includes('Convites') && !content(tree).includes('Beta fechado'));
  const filtros = nodes(tree).filter((n) => n.type === 'button' && n.props['aria-pressed'] !== undefined).map((n) => content(n));
  assert.deepEqual(filtros, ['Todos · 4', 'Pendentes · 2', 'Utilizados · 1', 'Expirados · 1', 'Revogados · 0']);
  find(tree, 'button', 'Pendentes · 2').props.onClick();
  tree = h.render(h.exports.default);
  assert.ok(content(tree).includes('pendente@b.com') && content(tree).includes('pendente2@b.com') && !content(tree).includes('usou@a.com'));
  find(tree, 'button', 'Revogados · 0').props.onClick();
  assert.ok(content(h.render(h.exports.default)).includes('Nenhum convite nesta situação.'));
});

// ------------------------------------------------------------------ B7 · app usa a projeção
test('B7: o app lê a assinatura pela projeção; sem a 0122 cai no select antigo; erro real não é engolido', async () => {
  const chamadas = [];
  const fake = (rpcResp) => ({
    rpc: async (nome, args) => { chamadas.push(['rpc', nome, args]); return rpcResp; },
    from: (t) => { const q = { select: () => q, eq: () => q, maybeSingle: async () => { chamadas.push(['from', t]); return { data: { status: 'active', plan: 'Profissional', amount: 79.9 }, error: null }; } }; return q; },
  });
  const carregar = (sb) => harness('src/lib/useSessao.js', { './supabase': { supabase: sb, mensagemErro: String, retornoAuthInicial: null }, './formDrafts': {}, './authFluxo': {} }).exports.carregarAssinatura;

  const tecnico = await carregar(fake({ data: { status: 'active', current_period_end: '2026-12-31' }, error: null }))('c1');
  assert.equal(JSON.stringify(tecnico), JSON.stringify({ status: 'active', current_period_end: '2026-12-31' }));
  assert.equal(JSON.stringify(chamadas.splice(0)), JSON.stringify([['rpc', 'zt_company_subscription', { p_company: 'c1' }]]), 'com a 0122 não lê a tabela');

  const antigo = await carregar(fake({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }))('c1');
  assert.equal(antigo.plan, 'Profissional');
  assert.deepEqual(chamadas.splice(0).map((c) => c[0]), ['rpc', 'from'], 'banco sem a 0122: select de antes');

  await assert.rejects(carregar(fake({ data: null, error: { code: '42501', message: 'Acesso negado' } }))('c1'), (e) => e?.code === '42501');
  assert.deepEqual(chamadas.splice(0).map((c) => c[0]), ['rpc'], 'acesso negado não cai no select');

  const app = read('src/App.jsx');
  assert.match(app, /valor: s\.assinatura\.amount == null \? null : Number\(s\.assinatura\.amount\)/);
  const legacy = read('src/legacy/ZiisTecApp.jsx');
  const bloqueada = legacy.slice(legacy.indexOf('function AssinaturaBloqueada('), legacy.indexOf('function Equipe('));
  assert.match(bloqueada, /\{proprietario && \(\n\s*<Panel/, 'plano e valor na tela de bloqueio só para o proprietário');
});

// ------------------------------------------------------------------ contratos SQL da V1.1
test('migrations V1.1: 0120–0122 únicas, 0119 reservada e não reutilizada; rollbacks fora do aplicador', () => {
  const files = readdirSync(path.join(ROOT, 'supabase')).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
  const numeros = files.map((f) => f.slice(0, 4));
  for (const n of ['0120', '0121', '0122']) assert.equal(numeros.filter((x) => x === n).length, 1, `número ${n} único`);
  assert.equal(numeros.includes('0119'), false, '0119 fica com o Cliente Zero (Ziis Manager); não é criada aqui');
  for (const f of ['0120_subscription_business_calendar', '0121_subscription_admin_controls', '0122_subscription_member_projection']) {
    const rb = read(`supabase/rollback/${f}_rollback.sql`);
    assert.match(rb, /^begin;$/m); assert.match(rb, /^commit;\s*$/m);
  }
  const runner = read('scripts/run-sql-rls-ci.sh');
  assert.match(runner, /find supabase -maxdepth 1 -type f -name '\[0-9\]\[0-9\]\[0-9\]\[0-9\]\*\.sql'/, 'o aplicador não desce em supabase/rollback');
  for (const t of ['v2_subscription_business_calendar_rollback', 'v2_subscription_admin_controls_rollback', 'v2_subscription_member_projection_rollback']) {
    assert.ok(runner.includes(`supabase/tests/${t}.sql`), t);
    const sql = read(`supabase/tests/${t}.sql`);
    assert.match(sql, /^begin;/m); assert.match(sql, /^rollback;\s*$/m);
  }
});

test('0120: guarda anti-0119, helpers invoker sem EXECUTE do cliente e nenhuma regra de assinatura no dia UTC', () => {
  const sql = read('supabase/0120_subscription_business_calendar.sql');
  assert.match(sql, /raise exception '0120: %\.% diverge do estado 0118/);
  assert.equal((sql.match(/^\s+\('(zt_private|public)','[a-z_]+','[0-9a-f]{32}'\)/gm) || []).length, 8, 'oito impressões digitais');
  assert.match(sql, /select \(p_at at time zone 'America\/Sao_Paulo'\)::date/);
  assert.match(sql, /revoke all on function zt_private\.zt_business_today\(\) from public, anon, authenticated;/);
  // Corpo das oito funções (da primeira definição até a pós-condição, que só cita o nome ao procurar).
  const corpo = semComentarios(sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION'), sql.indexOf('do $post$')));
  assert.equal(/\bcurrent_date\b/i.test(corpo), false, 'nenhuma função substituída usa current_date');
  assert.match(sql, /do \$post\$[\s\S]*p\.prosrc ~\* '\\mcurrent_date\\M'/, 'a própria migration confere que não sobrou current_date');
  assert.equal((corpo.match(/zt_private\.zt_business_today\(\)/g) || []).length >= 9, true);
  // Fora dos corpos de função (que só trocam a data de referência), nenhum comando muda estrutura ou dado.
  const topo = semComentarios(sql).replace(/\$(function|guard|post)?\$[\s\S]*?\$\1\$/g, '');
  assert.equal(/\b(create|alter|drop)\s+(table|policy)\b|\binsert\s+into\b|\bupdate\s+\w|\bdelete\s+from\b/i.test(topo), false,
    'a 0120 não cria tabela/policy nem muda dado');
});

test('0121: proprietário só cancela trial/active e só desfaz o próprio cancelamento; cancelamento admin com MFA e motivo', () => {
  const sql = semComentarios(read('supabase/0121_subscription_admin_controls.sql'));
  assert.match(sql, /\('zt_private','zt_cancel_subscription','0dfba2f8c7bcea9fd1ce609033e660d5'\)/);
  assert.match(sql, /if v_sub\.status not in \('trial','active'\) then\s+raise exception 'A assinatura está suspensa ou com pagamento pendente\. Fale com a ZiisTec\.' using errcode='42501';/);
  assert.match(sql, /a\.action='subscription_canceled_by_owner'\s+and \(a\.after_data->>'canceled_at'\)::timestamptz=v_sub\.canceled_at\) then\s+raise exception 'Esta assinatura foi cancelada pela ZiisTec\./);
  assert.match(sql, /if not public\.zt_is_platform_admin\(\) then\s+raise exception 'Acesso administrativo necessário' using errcode='42501';/);
  assert.match(sql, /char_length\(v_reason\)<3 or char_length\(v_reason\)>500/);
  assert.match(sql, /revoke all on function public\.zt_platform_cancel_subscription\(uuid,text\) from public, anon;/);
  assert.equal(/\bdelete\s+from\b|\b(create|alter|drop)\s+(table|policy)\b|add\s+column/i.test(sql), false, 'nenhuma exclusão, tabela, policy ou coluna');
  assert.match(read('src/lib/platformApi.js'), /supabase\.rpc\('zt_platform_cancel_subscription',\{p_company:companyId,p_reason:motivo\}\)/);
});

test('0122: linha bruta só para proprietário/admin; projeção por papel sem plano/valor para o técnico', () => {
  const sql = semComentarios(read('supabase/0122_subscription_member_projection.sql'));
  assert.match(sql, /if v_qual is distinct from '\(zt_is_member\(company_id\) OR zt_is_platform_admin\(\)\)' then/);
  assert.match(sql, /alter policy p_subs_select on public\.subscriptions\s+using \(public\.zt_is_owner\(company_id\) or public\.zt_is_platform_admin\(\)\);/);
  assert.match(sql, /\|\| case when v_full then jsonb_build_object\('plan',v_sub\.plan,'amount',v_sub\.amount\) else '\{\}'::jsonb end;/);
  assert.equal(/provider/.test(sql), false, 'identificadores do provedor nunca saem pela projeção');
  assert.match(sql, /revoke all on function public\.zt_company_subscription\(uuid\) from public, anon;/);
  assert.match(read('supabase/rollback/0122_subscription_member_projection_rollback.sql'),
    /alter policy p_subs_select on public\.subscriptions\s+using \(public\.zt_is_member\(company_id\) or public\.zt_is_platform_admin\(\)\);/);
});

// ------------------------------------------------------------------ Release · pacote da Hostinger
test('Pacote Hostinger: nunca leva .htaccess (preserva www/HSTS feitos à mão) e tem ordem estável', async () => {
  const { arquivosDoPacote, ehHtaccess } = await import(new URL('../../scripts/package-hostinger.mjs', import.meta.url).href);
  const lista = arquivosDoPacote(['index.html', '.htaccess', 'assets/b.js', 'assets\\a.js', 'sub/.htaccess', 'brand/logo.png']);
  assert.equal(JSON.stringify(lista), JSON.stringify(['assets/a.js', 'assets/b.js', 'brand/logo.png', 'index.html']));
  assert.equal(ehHtaccess('.htaccess') && ehHtaccess('x/.htaccess') && !ehHtaccess('htaccess.txt'), true);
  const script = read('scripts/package-hostinger.mjs');
  assert.match(script, /if \(noZip\.some\(ehHtaccess\)\) falhar\('o zip contém \.htaccess'\);/, 'confere o zip pronto, não só a lista');
  assert.match(script, /if \(git\('status', '--porcelain'\)\) falhar/, 'só empacota commit exato');
  assert.match(read('package.json'), /"package:hostinger": "node scripts\/package-hostinger\.mjs"/);
});
