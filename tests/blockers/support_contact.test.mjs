import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, content, nodes, read } from './support/react-harness.mjs';
import { canalSuporte, linksSuporte } from '../../src/lib/supportContact.js';

/*
  Canal de suporte nas telas de assinatura bloqueada / Minha conta / Configurações: vem do build
  (VITE_SUPPORT_WHATSAPP, VITE_SUPPORT_EMAIL). Nada é inventado: sem valor válido não aparece nada e o texto
  atual continua. Valores fora do formato (outro esquema, texto solto) são ignorados.
*/

test('sem configuração: nenhum canal, nenhum link', () => {
  assert.deepEqual(canalSuporte({}), { whatsapp: '', email: '', configurado: false });
  assert.deepEqual(linksSuporte({ empresa: 'Gelo Bom' }, canalSuporte({})), []);
});

test('valores inválidos são ignorados (nada de esquema estranho ou número curto)', () => {
  for (const env of [
    { VITE_SUPPORT_WHATSAPP: 'javascript:alert(1)' }, { VITE_SUPPORT_WHATSAPP: '1234' }, { VITE_SUPPORT_WHATSAPP: '0011987654321' },
    { VITE_SUPPORT_WHATSAPP: '55 11 98765-4321 ramal' }, { VITE_SUPPORT_EMAIL: 'atendimento' }, { VITE_SUPPORT_EMAIL: 'a b@ziistec.com' },
    { VITE_SUPPORT_EMAIL: 'x@y"><script>.com' }, { VITE_SUPPORT_EMAIL: 'mailto:a@b.com' }, { VITE_SUPPORT_WHATSAPP: '   ', VITE_SUPPORT_EMAIL: '' },
  ]) assert.equal(canalSuporte(env).configurado, false, JSON.stringify(env));
});

test('número e e-mail válidos viram WhatsApp e mailto com a mensagem da empresa', () => {
  const canal = canalSuporte({ VITE_SUPPORT_WHATSAPP: '+55 (11) 98765-4321', VITE_SUPPORT_EMAIL: ' Suporte@Exemplo.COM.br ' });
  assert.deepEqual(canal, { whatsapp: '5511987654321', email: 'suporte@exemplo.com.br', configurado: true });
  const [wa, mail] = linksSuporte({ empresa: 'Gelo Bom & Cia', motivo: 'regularizar a assinatura' }, canal);
  const msg = 'Olá! Sou da empresa Gelo Bom & Cia e quero regularizar a assinatura da ZiisTec.';
  assert.deepEqual(wa, { tipo: 'whatsapp', rotulo: 'Falar no WhatsApp', href: `https://wa.me/5511987654321?text=${encodeURIComponent(msg)}` });
  assert.equal(mail.rotulo, 'Enviar e-mail (suporte@exemplo.com.br)');
  assert.equal(mail.href, `mailto:suporte@exemplo.com.br?subject=${encodeURIComponent('Assinatura ZiisTec')}&body=${encodeURIComponent(msg)}`);
  assert.equal(linksSuporte({}, canalSuporte({ VITE_SUPPORT_EMAIL: 'a@b.co' })).length, 1, 'só o canal configurado aparece');
});

const botoes = (env) => {
  const h = harness('src/components/SupportContactLinks.jsx', { '../lib/supportContact': { linksSuporte: (o) => linksSuporte(o, canalSuporte(env)) } });
  return h.render(h.exports.default, { empresa: 'Gelo Bom', motivo: 'regularizar a assinatura' });
};

test('componente: sem configuração não renderiza; com configuração, links seguros em nova aba', () => {
  assert.equal(botoes({}), null);
  const tree = botoes({ VITE_SUPPORT_WHATSAPP: '5511987654321', VITE_SUPPORT_EMAIL: 'suporte@exemplo.com.br' });
  const links = nodes(tree).filter((n) => n.type === 'a');
  assert.deepEqual(links.map((a) => content(a)), ['Falar no WhatsApp', 'Enviar e-mail (suporte@exemplo.com.br)']);
  for (const a of links) {
    assert.match(a.props.href, /^(https:\/\/wa\.me\/|mailto:)/);
    assert.equal(a.props.rel, 'noopener noreferrer');
    assert.equal(a.props.target, '_blank');
  }
});

test('as quatro telas usam o canal; o texto atual continua; nenhum contato fixo no código', () => {
  const legado = read('src/legacy/ZiisTecApp.jsx');
  const bloqueio = legado.slice(legado.indexOf('function AssinaturaBloqueada('), legado.indexOf('function Equipe('));
  assert.match(bloqueio, /\{proprietario \? resumo\.contato : "Fale com o responsável pela empresa para retomar o acesso\."\}/);
  assert.match(bloqueio, /\{proprietario && <SupportContactLinks empresa=\{empresa\.nome\} motivo="regularizar a assinatura"/);
  assert.match(legado, /Entre em contato com a ZiisTec para renovar o acesso\.\n\s*<\/p>\n\s*<SupportContactLinks empresa=\{empresa\.nome\} className="mt-3" \/>/);
  assert.match(read('src/components/MinhaConta.jsx'), /\{resumo\.contato && <SupportContactLinks empresa=\{empresa\}/);
  assert.match(read('src/screens/v2/SettingsV2.jsx'), /renovar o acesso\.<\/p><SupportContactLinks empresa=\{companyName\}/);
  assert.match(read('src/lib/subscriptionDisplay.js'), /Entre em contato com a ZiisTec para continuar\./);
  for (const f of ['src/lib/supportContact.js', 'src/components/SupportContactLinks.jsx']) {
    assert.doesNotMatch(read(f), /wa\.me\/\d|@ziistec\.com|\b55\d{10,11}\b/, `${f}: contato fixo no código`);
  }
});
