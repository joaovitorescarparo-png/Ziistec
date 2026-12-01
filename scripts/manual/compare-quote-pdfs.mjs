// Compara dois PDFs de orçamento (Vercel × Edge Function) ignorando só a data/hora de criação
// que o pdf-lib grava (CreationDate/ModDate, dentro de um stream comprimido).
// Uso: node scripts/manual/compare-quote-pdfs.mjs ORC-0001-vercel.pdf ORC-0001-edge.pdf
// Par do teste manual de scripts/manual/quote-pdf-parity-console.js. Sai com 0 se forem idênticos.
import fs from 'node:fs';
import { PDFDocument } from 'pdf-lib';

const normalizar = async (bytes) => {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  doc.setCreationDate(new Date(0));
  doc.setModificationDate(new Date(0));
  return Buffer.from(await doc.save({ useObjectStreams: false }));
};

const [a, b] = process.argv.slice(2);
if (!a || !b) { console.error('Uso: node scripts/manual/compare-quote-pdfs.mjs <vercel.pdf> <edge.pdf>'); process.exit(2); }
const [bytesA, bytesB] = [fs.readFileSync(a), fs.readFileSync(b)];
for (const [nome, bytes] of [[a, bytesA], [b, bytesB]]) {
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') { console.error(`${nome} não é um PDF`); process.exit(2); }
}
const iguais = (await normalizar(bytesA)).equals(await normalizar(bytesB));
const paginas = async (bytes) => (await PDFDocument.load(bytes, { updateMetadata: false })).getPageCount();
console.log(JSON.stringify({ a: { bytes: bytesA.length, paginas: await paginas(bytesA) }, b: { bytes: bytesB.length, paginas: await paginas(bytesB) }, identicosSemData: iguais }));
process.exit(iguais ? 0 : 1);
