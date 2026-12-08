/*
  Pacote da Hostinger (`ziistec.com`) a partir do `dist/` de um build `production-static`.

  O `.htaccess` NUNCA entra no pacote. O `public_html/.htaccess` de Production tem ajustes feitos à mão
  (redirecionamento do `www` e HSTS) que um deploy não pode sobrescrever. O `.htaccess` gerado pelo build sai ao lado
  do zip, só como referência para comparar a CSP e o fallback da SPA.

  Uso (checkout limpo, depois de `npm ci && npm run build` sem VERCEL_ENV):
    node scripts/package-hostinger.mjs <pasta-de-saída>

  Gera na pasta de saída:
    ziistec-hostinger-<sha>.zip            conteúdo do dist/ sem .htaccess, ordem e datas fixas (reproduzível)
    ziistec-hostinger-<sha>.zip.sha256     checksum do zip (formato sha256sum)
    ziistec-hostinger-<sha>.MANIFEST.txt   sha256, tamanho e caminho de cada arquivo do zip
    ziistec-hostinger-<sha>.htaccess-gerado.txt   referência; NÃO enviar para o public_html
*/

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/* Nenhum .htaccess, em nenhuma pasta, vai para o public_html por este pacote. */
export const ehHtaccess = (rel) => path.posix.basename(String(rel).replaceAll('\\', '/')) === '.htaccess';

/* Lista final do pacote: sem .htaccess, ordenada por byte (mesma ordem em qualquer máquina). */
export function arquivosDoPacote(relativos) {
  return [...relativos].map((r) => String(r).replaceAll('\\', '/')).filter((r) => !ehHtaccess(r)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function listar(raiz, base = raiz) {
  const saida = [];
  for (const e of readdirSync(raiz, { withFileTypes: true })) {
    const completo = path.join(raiz, e.name);
    if (e.isDirectory()) saida.push(...listar(completo, base));
    else if (e.isFile()) saida.push(path.relative(base, completo).split(path.sep).join('/'));
    else throw new Error(`entrada inesperada no dist: ${completo}`);
  }
  return saida;
}

const sha256 = (arquivo) => createHash('sha256').update(readFileSync(arquivo)).digest('hex');
const git = (...args) => {
  const r = spawnSync('git', args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr || `git ${args.join(' ')} falhou`);
  return r.stdout.trim();
};
const falhar = (msg) => { console.error(`HOSTINGER_PACKAGE: ${msg}`); process.exit(1); };

function main() {
  const destino = process.argv[2];
  if (!destino) falhar('informe a pasta de saída: node scripts/package-hostinger.mjs <pasta>');
  if (git('status', '--porcelain')) falhar('checkout sujo; o pacote só sai de um commit exato');
  const dist = path.resolve('dist');
  if (!existsSync(path.join(dist, 'index.html'))) falhar('dist/index.html ausente; rode npm run build antes');
  if (!existsSync(path.join(dist, '.htaccess'))) falhar('dist/.htaccess ausente: o build não é production-static (VERCEL_ENV definido?)');

  const sha = git('rev-parse', '--short=12', 'HEAD');
  const epoch = Number(git('log', '-1', '--format=%ct', 'HEAD'));
  const nome = `ziistec-hostinger-${sha}`;
  const arquivos = arquivosDoPacote(listar(dist));
  if (arquivos.some(ehHtaccess) || !arquivos.includes('index.html')) falhar('lista do pacote inválida');

  mkdirSync(destino, { recursive: true });
  const zip = path.resolve(destino, `${nome}.zip`);
  rmSync(zip, { force: true });

  /* Cópia com data fixa (a do commit) para o zip sair igual byte a byte em qualquer build do mesmo commit. */
  const palco = mkdtempSync(path.join(os.tmpdir(), 'ziistec-hostinger-'));
  try {
    const data = new Date(epoch * 1000);
    for (const rel of arquivos) {
      const alvo = path.join(palco, rel);
      mkdirSync(path.dirname(alvo), { recursive: true });
      copyFileSync(path.join(dist, rel), alvo);
      utimesSync(alvo, data, data);
    }
    const r = spawnSync('zip', ['-X', '-D', '-q', '-@', zip], { cwd: palco, input: `${arquivos.join('\n')}\n`, encoding: 'utf8', env: { ...process.env, TZ: 'UTC' } });
    if (r.status !== 0) falhar(`zip falhou: ${r.stderr}`);
  } finally {
    rmSync(palco, { recursive: true, force: true });
  }

  const conferencia = spawnSync('unzip', ['-Z1', zip], { encoding: 'utf8' });
  if (conferencia.status !== 0) falhar(`unzip -Z1 falhou: ${conferencia.stderr}`);
  const noZip = conferencia.stdout.split('\n').filter(Boolean);
  if (noZip.some(ehHtaccess)) falhar('o zip contém .htaccess');
  if (noZip.join('\n') !== arquivos.join('\n')) falhar('o zip não corresponde à lista do dist');

  const manifesto = arquivos.map((rel) => `${sha256(path.join(dist, rel))}  ${String(statSync(path.join(dist, rel)).size).padStart(9)}  ${rel}`);
  writeFileSync(path.resolve(destino, `${nome}.MANIFEST.txt`), [
    `# ${nome}.zip — commit ${git('rev-parse', 'HEAD')}`,
    '# Conteúdo do dist/ sem .htaccess (o public_html/.htaccess de Production fica como está).',
    '# sha256  tamanho  caminho',
    ...manifesto,
    '',
  ].join('\n'));
  const somaZip = sha256(zip);
  writeFileSync(path.resolve(destino, `${nome}.zip.sha256`), `${somaZip}  ${nome}.zip\n`);
  copyFileSync(path.join(dist, '.htaccess'), path.resolve(destino, `${nome}.htaccess-gerado.txt`));

  console.log(`HOSTINGER_PACKAGE: OK — ${nome}.zip (${arquivos.length} arquivos, sem .htaccess) sha256 ${somaZip}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
