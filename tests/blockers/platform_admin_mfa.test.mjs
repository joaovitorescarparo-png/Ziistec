import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, content, find, nodes, tick } from './support/react-harness.mjs';

/*
  Primeiro administrador da plataforma: o cadastro do autenticador (TOTP) não pode travar.
  Reproduzido no Auth local (GoTrue v2.196): um segundo enroll com o mesmo nome devolve 422 mfa_factor_name_conflict.
  Quem abriu a tela de cadastro e recarregou (ou fechou antes de ler o QR) ficava preso em "Não foi possível falar com
  o servidor" para sempre, porque o fator "unverified" continuava lá. Erros do segundo fator chegavam em inglês.
*/

const NOME = 'ZiisTec Administração';
const pendente = { id: 'pendente', factor_type: 'totp', status: 'unverified', friendly_name: NOME };
const verificado = { id: 'verificado', factor_type: 'totp', status: 'verified', friendly_name: NOME };

function gate({ fatores = [], enrollDesligado = false } = {}) {
  const log = [];
  let lista = [...fatores];
  let aal = 'aal1';
  const mfa = {
    getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: aal }, error: null }),
    listFactors: async () => ({ data: { all: [...lista], totp: lista.filter((f) => f.status === 'verified'), phone: [] }, error: null }),
    unenroll: async ({ factorId }) => { log.push(`unenroll:${factorId}`); lista = lista.filter((f) => f.id !== factorId); return { data: { id: factorId }, error: null }; },
    enroll: async ({ friendlyName }) => {
      log.push('enroll');
      if (enrollDesligado) return { data: null, error: { code: 'mfa_totp_enroll_not_enabled', status: 422, message: 'MFA enroll is disabled for TOTP' } };
      if (lista.some((f) => f.friendly_name === friendlyName)) {
        return { data: null, error: { code: 'mfa_factor_name_conflict', status: 422, message: `A factor with the friendly name "${friendlyName}" for this user already exists` } };
      }
      lista.push({ id: 'novo', factor_type: 'totp', status: 'unverified', friendly_name: friendlyName });
      return { data: { id: 'novo', totp: { qr_code: 'data:image/svg+xml;utf-8,<svg/>', secret: 'SEGREDOTOTP' } }, error: null };
    },
    challenge: async ({ factorId }) => { log.push(`challenge:${factorId}`); return { data: { id: `desafio-${log.length}` }, error: null }; },
    verify: async ({ code }) => {
      log.push(`verify:${code}`);
      if (code !== '654321') return { data: null, error: { code: 'mfa_verification_failed', status: 422, message: 'Invalid TOTP code entered' } };
      aal = 'aal2';
      return { data: {}, error: null };
    },
  };
  const supabase = { auth: { mfa, refreshSession: async () => ({ data: {}, error: null }) } };
  const h = harness('src/screens/PlatformAdminGate.jsx', {
    '../lib/supabase': { supabase, mensagemErro: () => 'Não foi possível falar com o servidor agora. Tente novamente em instantes.' },
    './Carregando': { default: () => null },
  });
  const render = () => h.render(h.exports.default, { perfil: { id: 'admin' }, sair() {} });
  const assentar = async () => { for (let i = 0; i < 8; i++) await tick(); return render(); };
  const digitar = async (codigo) => {
    find(render(), 'input').props.onChange({ target: { value: codigo } });
    await find(render(), 'button', 'Confirmar segundo fator').props.onClick();
    return assentar();
  };
  return { render, assentar, digitar, log, lista: () => lista };
}

const alerta = (tree) => nodes(tree).find((n) => n.props?.role === 'alert');

test('cadastro interrompido não trava o administrador: fator pendente é removido e o QR novo aparece', async () => {
  const g = gate({ fatores: [pendente] });
  g.render();
  const tree = await g.assentar();
  assert.deepEqual(g.log.slice(0, 3), ['unenroll:pendente', 'enroll', 'challenge:novo'], g.log.join(' '));
  assert.equal(alerta(tree), undefined, content(alerta(tree)));
  assert.ok(find(tree, 'img'), 'QR do novo cadastro');
  assert.ok(content(tree).includes('SEGREDOTOTP'), 'chave manual do novo cadastro');
  assert.deepEqual(g.lista().map((f) => f.id), ['novo']);
});

test('fator já verificado nunca é removido: vai direto para o código', async () => {
  const g = gate({ fatores: [verificado] });
  g.render();
  const tree = await g.assentar();
  assert.deepEqual(g.log, ['challenge:verificado']);
  assert.equal(find(tree, 'img'), undefined, 'sem QR para quem já cadastrou');
  assert.ok(find(tree, 'input'));
});

test('código errado: mensagem em português, alerta acessível, QR continua na tela e há novo desafio; código certo libera', async () => {
  const g = gate();
  g.render();
  await g.assentar();
  let tree = await g.digitar('123456');
  const aviso = content(alerta(tree));
  assert.match(aviso, /^Código incorreto\./, aviso);
  assert.doesNotMatch(aviso, /Invalid|TOTP code/);
  assert.ok(find(tree, 'img') && content(tree).includes('SEGREDOTOTP'), 'quem ainda não leu o QR não perde o cadastro');
  assert.deepEqual(g.log.slice(-2), ['verify:123456', 'challenge:novo']);
  tree = await g.digitar('654321');
  assert.equal(alerta(tree), undefined);
  assert.doesNotMatch(content(tree), /Proteção da administração/, 'painel liberado com aal2');
});

test('TOTP desligado no projeto: o administrador vê a causa, não "sem servidor"', async () => {
  const g = gate({ enrollDesligado: true });
  g.render();
  const aviso = content(alerta(await g.assentar()));
  assert.match(aviso, /dois fatores \(TOTP\) está desativada/, aviso);
});
