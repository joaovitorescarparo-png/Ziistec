// Processo filho do teste quote_pdf_corrupt_image: gera UM PDF (rota da Vercel ou handler da Edge) com uma imagem
// montada aqui e imprime o resultado. Fica num processo separado porque o defeito reproduzido é um laço infinito:
// o processo pai mata o filho no tempo-limite em vez de travar a suíte.
import zlib from 'node:zlib';
import * as pdfLib from 'pdf-lib';
import * as H from './quote-pdf-harness.mjs';

const { CASO, GERADOR = 'vercel', ALVO = 'logo' } = process.env;
const crc = (buf) => zlib.crc32(buf) >>> 0;
const bloco = (tipo, dados) => {
  const t = Buffer.from(tipo, 'ascii');
  const tam = Buffer.alloc(4); tam.writeUInt32BE(dados.length);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, dados])));
  return Buffer.concat([tam, t, dados, c]);
};
const ASSINATURA = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CANAIS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
// PNG válido em qualquer formato: profundidade, tipo de cor, paleta e entrelaçamento Adam7.
function pngCru({ w, h, bits = 8, cor = 6, entrelace = 0 }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = bits; ihdr[9] = cor; ihdr[12] = entrelace;
  const linha = (largura) => 1 + Math.ceil((largura * CANAIS[cor] * bits) / 8);
  const passes = entrelace ? ADAM7.map(([x0, y0, dx, dy]) => [Math.ceil((w - x0) / dx), Math.ceil((h - y0) / dy)]) : [[w, h]];
  const partes = [];
  let k = 0;
  for (const [pw, ph] of passes) {
    if (!(pw > 0 && ph > 0)) continue;
    for (let y = 0; y < ph; y++) { const l = Buffer.alloc(linha(pw)); for (let i = 1; i < l.length; i++) l[i] = (k++ * 37) & 0xff; partes.push(l); }
  }
  const plte = cor === 3 ? [bloco('PLTE', Buffer.from(Array.from({ length: 16 * 3 }, (_, i) => (i * 15) & 0xff)))] : [];
  return Buffer.concat([ASSINATURA, bloco('IHDR', ihdr), ...plte, bloco('IDAT', zlib.deflateSync(Buffer.concat(partes))), bloco('IEND', Buffer.alloc(0))]);
}
// O arquivo que travou o navegador na revisão: IDAT com deflate inválido (aqui com CRC recalculado, então só a
// validação do fluxo pega) e a variante com CRC errado (como chegou do upload).
const IDAT_RUIM = Buffer.from('789cedd0310d00000803b07f97be0c8c12d26d0a0000000000000000000000000000000000000000000000000000000000000000000000000000f00e0a40000001ae3a1a5e', 'hex');
const ihdr64 = (() => { const b = Buffer.alloc(13); b.writeUInt32BE(64, 0); b.writeUInt32BE(64, 4); b[8] = 8; b[9] = 6; return b; })();
const CASOS = {
  valida: () => H.png(120, 60, { alfa: true }),
  entrelacada: () => pngCru({ w: 37, h: 23, entrelace: 1 }),
  paleta4: () => pngCru({ w: 13, h: 7, bits: 4, cor: 3 }),
  cinza1: () => pngCru({ w: 33, h: 9, bits: 1, cor: 0 }),
  rgb16: () => pngCru({ w: 5, h: 5, bits: 16, cor: 2 }),
  deflateInvalido: () => Buffer.concat([ASSINATURA, bloco('IHDR', ihdr64), bloco('IDAT', IDAT_RUIM), bloco('IEND', Buffer.alloc(0))]),
  crcRuim: () => { const b = Buffer.concat([ASSINATURA, bloco('IHDR', ihdr64), bloco('IDAT', IDAT_RUIM), bloco('IEND', Buffer.alloc(0))]); b[33 + 8 + 5] ^= 0x55; return b; },
  cortado: () => { const b = H.png(200, 200, { alfa: true }); return b.subarray(0, Math.floor(b.length * 0.6)); },
  // JPEG: o pdf-lib só lê os marcadores até o SOF; sem SOF ou com segmento de tamanho zero ele lança erro (vira "sem logo").
  jpgSemSOF: () => Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10]), Buffer.alloc(64, 0x41)]),
  jpgTamanhoZero: () => Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x00, 0xFF, 0xE1, 0x00, 0x00, 0x00, 0x00]),
  jpgValida: () => H.jpeg(320, 160),
  bomba: () => { const b = Buffer.alloc(13); b.writeUInt32BE(30000, 0); b.writeUInt32BE(30000, 4); b[8] = 8; b[9] = 2; return Buffer.concat([ASSINATURA, bloco('IHDR', b), bloco('IDAT', zlib.deflateSync(Buffer.alloc(100))), bloco('IEND', Buffer.alloc(0))]); },
};

const bytes = CASOS[CASO]();
const P1 = 'a4444444-4444-4444-8444-444444444441';
const cenario = ALVO === 'logo'
  ? { empresa: { ...H.empresaBase(), logo_path: `${H.COMPANY}/logo` }, objetos: { [`zt-branding/${H.COMPANY}/logo`]: [CASO.startsWith('jpg') ? 'image/jpeg' : 'image/png', bytes] } }
  : { orcamento: H.orcamentoBase({ show_product_images: true }), itens: [H.item(1, { kind: 'product', product_id: P1, name: 'Ar-condicionado' })],
    produtos: { [P1]: { id: P1, image_path: `${H.COMPANY}/p1`, warranty_months: 0 } }, objetos: { [`zt-product-images/${H.COMPANY}/p1`]: ['image/png', bytes] } };

const inicio = Date.now();
let status, pdf;
if (GERADOR === 'edge') {
  const { criarHandlerPdfOrcamento } = await import('../../../supabase/functions/quote-pdf/handler.js');
  const fetchImpl = H.fetchDoCenario({ empresa: H.empresaBase(), cliente: H.clienteBase(), orcamento: H.orcamentoBase(), itens: [H.item(1)], ...cenario });
  const edge = criarHandlerPdfOrcamento({ pdfLib, supabaseUrl: 'https://xadoktssibuuebzzjrhv.supabase.co', apiKey: 'sb_publishable_teste', fetchImpl, registrarErro: () => {} });
  const r = await edge(new Request('http://localhost/functions/v1/quote-pdf', { method: 'POST',
    headers: { origin: 'https://ziistec.com', authorization: 'Bearer t', 'content-type': 'application/json' },
    body: JSON.stringify({ quoteId: H.QUOTE, companyId: H.COMPANY }) }));
  status = r.status; pdf = Buffer.from(await r.arrayBuffer());
} else {
  const r = await H.gerar(cenario);
  status = r.status; pdf = r.bytes;
}
const texto = pdf.toString('latin1');
console.log(JSON.stringify({ status, pdf: texto.startsWith('%PDF-'), imagens: (texto.match(/\/Subtype \/Image/g) || []).length, ms: Date.now() - inicio }));
