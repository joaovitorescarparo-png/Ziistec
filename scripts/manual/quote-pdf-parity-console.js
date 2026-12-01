// Teste do PDF novo: Edge Function `quote-pdf` × rota da Vercel `/api/quote-pdf`, com a sessão REAL do proprietário.
// Onde: https://ziistec.vercel.app, logado como proprietário da JS Connect, no Console do navegador (F12).
// O que faz: lê o ORC-0001 (só leitura, pela RLS), pede o PDF às DUAS rotas com o seu próprio token,
// mostra status/tipo/tamanho e baixa os dois arquivos. Nada é alterado; a cota registra exatamente 2 usos
// (um por rota). Não cria orçamento: usa o ORC-0001 existente. Depois, compare os arquivos com
// node scripts/manual/compare-quote-pdfs.mjs ORC-0001-vercel.pdf ORC-0001-edge.pdf
(async () => {
  const URL_SUPABASE = 'https://diztevlpbcfqleizswxr.supabase.co';
  const CHAVE_PUBLICA = 'sb_publishable_SGA5FVYLYicO1piUDRb-Rw_wNSxgqyw';
  const sessao = JSON.parse(localStorage.getItem('sb-diztevlpbcfqleizswxr-auth-token') || 'null');
  const token = sessao?.access_token;
  if (!token) return console.error('Sem sessão: entre na ZiisTec e rode de novo.');
  const cab = { apikey: CHAVE_PUBLICA, Authorization: `Bearer ${token}` };
  const lista = await fetch(`${URL_SUPABASE}/rest/v1/quotes?select=id,company_id,number&number=eq.ORC-0001&deleted_at=is.null&limit=1`, { headers: cab }).then((r) => r.json());
  if (!Array.isArray(lista) || !lista[0]) return console.error('ORC-0001 não encontrado para esta sessão.');
  const { id: quoteId, company_id: companyId, number } = lista[0];
  const corpo = JSON.stringify({ quoteId, companyId });
  const pedir = async (rotulo, arquivo, url, headers) => {
    const r = await fetch(url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: corpo });
    const bytes = new Uint8Array(await r.arrayBuffer());
    return { rotulo, arquivo, status: r.status, tipo: r.headers.get('content-type'), inicio: new TextDecoder().decode(bytes.slice(0, 5)), bytes };
  };
  const resultados = [
    await pedir('Vercel /api/quote-pdf', `${number}-vercel.pdf`, '/api/quote-pdf', { Authorization: `Bearer ${token}` }),
    await pedir('Edge quote-pdf', `${number}-edge.pdf`, `${URL_SUPABASE}/functions/v1/quote-pdf`, cab),
  ];
  console.table(resultados.map(({ rotulo, status, tipo, inicio, bytes }) => ({ rota: rotulo, status, contentType: tipo, inicio, bytes: bytes.length, quando: new Date().toISOString() })));
  for (const x of resultados) {
    if (x.status === 200 && x.inicio === '%PDF-') {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([x.bytes], { type: 'application/pdf' }));
      a.download = x.arquivo;
      a.click();
    } else {
      console.log(x.rotulo, 'respondeu:', new TextDecoder().decode(x.bytes).slice(0, 300));
    }
  }
  console.log('Baixados: ORC-0001-vercel.pdf e ORC-0001-edge.pdf. Anexe os dois na conversa para a comparação byte a byte.');
})();
