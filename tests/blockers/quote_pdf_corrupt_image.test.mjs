import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/*
  Logo ou foto de produto em PNG danificado (upload cortado, arquivo corrompido) travava a geração do PDF: o
  decodificador PNG dentro do pdf-lib (UPNG) tem inflate próprio que entra em laço infinito com fluxo inválido, sem
  lançar erro, então o "vira sem logo" nunca acontecia e o PDF nunca saía (CPU a 100% até o tempo-limite da função).
  Reproduzido no navegador da revisão de primeiro uso e isolado com pdf-lib.embedPng. O PDF tem de sair sem a imagem
  ruim e continuar incorporando PNG válido de todos os formatos. Cada caso roda num processo filho com tempo-limite.
*/

const FILHO = fileURLToPath(new URL('./support/pdf-imagem-filho.mjs', import.meta.url));
function gerar(caso, { gerador = 'vercel', alvo = 'logo' } = {}) {
  const r = spawnSync(process.execPath, [FILHO], { env: { ...process.env, CASO: caso, GERADOR: gerador, ALVO: alvo }, encoding: 'utf8', timeout: 20000, killSignal: 'SIGKILL' });
  assert.notEqual(r.signal, 'SIGKILL', `${caso}/${gerador}/${alvo}: a geração do PDF travou (não terminou em 20 s)`);
  assert.equal(r.status, 0, `${caso}: ${r.stderr.slice(0, 400)}`);
  return JSON.parse(r.stdout.trim().split('\n').at(-1));
}

for (const gerador of ['vercel', 'edge']) {
  test(`${gerador}: PNG/JPEG danificado na logo vira "sem logo" e o PDF sai`, () => {
    for (const caso of ['crcRuim', 'deflateInvalido', 'cortado', 'bomba', 'jpgSemSOF', 'jpgTamanhoZero']) {
      const r = gerar(caso, { gerador });
      assert.equal(r.status, 200, caso);
      assert.equal(r.pdf, true, caso);
      assert.equal(r.imagens, 0, `${caso}: sem a imagem ruim`);
    }
  });

  test(`${gerador}: foto de produto em PNG danificado fica de fora e o item continua`, () => {
    const r = gerar('deflateInvalido', { gerador, alvo: 'produto' });
    assert.deepEqual([r.status, r.pdf, r.imagens], [200, true, 0]);
  });
}

test('PNG válido continua no PDF em todos os formatos: alfa, entrelaçado, paleta 4 bits, cinza 1 bit e 16 bits', () => {
  for (const caso of ['valida', 'entrelacada', 'paleta4', 'cinza1', 'rgb16', 'jpgValida']) {
    for (const gerador of ['vercel', 'edge']) {
      const r = gerar(caso, { gerador });
      assert.equal(r.status, 200, `${caso}/${gerador}`);
      assert.ok(r.imagens >= 1, `${caso}/${gerador}: logo válida incorporada (${r.imagens})`);
    }
  }
  const produto = gerar('paleta4', { alvo: 'produto' });
  assert.ok(produto.imagens >= 1, 'miniatura PNG válida do produto');
});

test('Contrato: a mesma checagem nos dois geradores (Vercel e Edge) e antes de todo embedPng', async () => {
  const { readFileSync } = await import('node:fs');
  const trecho = (p) => {
    const s = readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
    return { s, guarda: s.slice(s.indexOf('const CANAIS_PNG'), s.indexOf('// Quantidade sem rótulo genérico')) };
  };
  const vercel = trecho('api/quote-pdf.js');
  const edge = trecho('supabase/functions/quote-pdf/handler.js');
  assert.ok(vercel.guarda.includes('async function pngIntegro(bytes)'));
  assert.equal(edge.guarda, vercel.guarda, 'pngIntegro idêntica nas duas cópias');
  for (const { s } of [vercel, edge]) {
    assert.equal((s.match(/pdf\.embedPng\(bytes\)/g) || []).length, 2, 'logo e foto de produto');
    assert.match(s, /\(await pngIntegro\(bytes\)\) \? \{image:await pdf\.embedPng\(bytes\),note:''\}/);
    assert.match(s, /if \(tipo === 'png' && !\(await pngIntegro\(bytes\)\)\) return null;\n\s*const imagem = tipo === 'png' \? await pdf\.embedPng\(bytes\)/);
  }
});
