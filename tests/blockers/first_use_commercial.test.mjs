import test from 'node:test';
import assert from 'node:assert/strict';
import { read } from './support/react-harness.mjs';

/*
  Revisão de primeiro uso dos primeiros clientes (navegador real contra o Supabase local, telas medidas em 360, 390,
  412 e 768 px). Só fricções comprovadas:
  1. Em 390–412 px o botão principal de Clientes, Ordens de serviço, Garantias e Financeiro saía da tela
     ("Novo lançamento" ia até 476 px numa tela de 390). O cabeçalho agora quebra a ação para a linha de baixo.
  2. Convite de técnico sem e-mail automático (a team-invite-email ainda não está publicada em Production) dizia só
     "se a pessoa já possui conta, basta entrar": o dono não sabia o que mandar para um técnico novo. Agora o diálogo
     traz o link deste ambiente e a instrução de criar a conta com o mesmo e-mail (caminho validado no navegador:
     a conta nova entra direto como técnico da empresa certa).
*/

const legado = read('src/legacy/ZiisTecApp.jsx');

test('cabeçalho das telas: a ação quebra de linha em vez de sair da tela', () => {
  const head = legado.slice(legado.indexOf('const PageHead = '), legado.indexOf('\n);', legado.indexOf('const PageHead = ')));
  assert.match(head, /min-\[390px\]:flex-row min-\[390px\]:flex-wrap/);
  assert.match(head, /\{action && <div className="shrink-0 max-w-full">\{action\}<\/div>\}/);
});

test('convite de técnico sem e-mail automático: link do ambiente e instrução para conta nova', () => {
  assert.match(legado, /^import \{ redirectAuthAtual \} from "\.\.\/lib\/authRedirect";$/m);
  const semEmail = legado.match(/: `O convite ficou pendente para \$\{credencial\.email\}[^`]*`/)?.[0] || '';
  assert.match(semEmail, /Envie para a pessoa o link \$\{redirectAuthAtual\(\) \|\| "da ZiisTec que você está usando agora"\}/);
  assert.match(semEmail, /criar a conta \(ou entrar, se já tiver uma\) com este mesmo e-mail/);
  assert.match(semEmail, /libera depois que ela confirmar o e-mail/);
  // O convite só é gravado quando o endereço atual é autorizado (o link nunca sai vazio nem de outro ambiente).
  assert.match(read('src/lib/dataApiExtras.js'), /const redirectTo=redirectAuthAtual\(\);\n\s*if\(!redirectTo\) throw new Error/);
});
