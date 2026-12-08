import React, { useEffect, useMemo, useState } from 'react';
import { cancelarAssinaturaPlataformaDB, carregarPlataformaDB, definirPlanoDB, funcaoAusente, mudarStatusPlataformaDB, renovarAssinaturaDB } from '../lib/platformApi';
import { mensagemErro } from '../lib/supabase';
import { hojeComercialISO } from '../lib/dates';
import PlatformBetaInvites from './PlatformBetaInvites';

const brl=(v)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(v||0));
const label={trial:'Trial',ativa:'Ativa',pendente:'Pagamento pendente',suspensa:'Suspensa',cancelada:'Cancelada'};
const badge={trial:'bg-sky-50 text-sky-800',ativa:'bg-emerald-50 text-emerald-800',pendente:'bg-amber-50 text-amber-800',suspensa:'bg-orange-50 text-orange-800',cancelada:'bg-slate-100 text-slate-600'};
const FILTROS=[['todas','Todas'],['ativa','Ativas'],['trial','Em trial'],['pendente','Pagamento pendente'],['suspensa','Suspensas e canceladas']];
// Limites atuais das cotas (zt_consume_quote_pdf_quota / zt_consume_ai_quota), por usuário.
const LIMITE_PDF_DIA=300;
// Renovação registra período; não comprova pagamento (o motivo é texto livre).
const ACOES={subscription_renewed:'Renovação registrada',subscription_status_changed:'Status alterado',subscription_plan_changed:'Plano e valor',subscription_canceled:'Cancelamento pela ZiisTec',subscription_canceled_by_owner:'Cancelamento pelo cliente',subscription_reactivated_by_owner:'Reativação pelo cliente',beta_invite_created:'Convite criado',beta_invite_revoked:'Convite revogado'};
// Status do banco no texto do painel (auditoria grava o valor cru).
const rotuloDb=(st)=>label[{active:'ativa',trial:'trial',past_due:'pendente',suspended:'suspensa',canceled:'cancelada'}[st]]||st||'—';
const campo='w-full rounded-lg bg-white ring-1 ring-slate-200 px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-teal-600';

const isoLocal=(d)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
// Dia comercial (Brasília), o mesmo do banco: o último dia de validade vale inteiro em qualquer fuso do aparelho.
const hoje=()=>hojeComercialISO();
const somarDias=(iso,n)=>{const [y,m,d]=String(iso).split('-').map(Number);return isoLocal(new Date(y,m-1,d+n));};
const diasEntre=(de,ate)=>{const a=String(de).split('-').map(Number),b=String(ate).split('-').map(Number);return Math.round((new Date(b[0],b[1]-1,b[2])-new Date(a[0],a[1]-1,a[2]))/86400000);};
const dataBR=(iso)=>iso?String(iso).slice(0,10).split('-').reverse().join('/'):'—';
const plural=(n,um,varios)=>`${n} ${n===1?um:varios}`;
// Telefone e WhatsApp comerciais cadastrados pela empresa. Número brasileiro sem DDI ganha o 55 no link do WhatsApp.
const digitos=(v)=>String(v||'').replace(/\D/g,'');
const linkWhatsApp=(v)=>{const d=digitos(v);if(d.length<10||d.length>13) return null;return `https://wa.me/${d.length<=11?`55${d}`:d}`;};
// Mensagens das RPCs administrativas já são de produto (validação, permissão, não encontrada).
const mensagemRpc=(e,migration='0118')=>funcaoAusente(e)?`Este ajuste fica disponível depois que a migration ${migration} for aplicada neste banco.`
  :(['22023','P0002','42501'].includes(e?.code)&&e?.message?e.message:mensagemErro(e));

function validade(fim){
  if(!fim) return {texto:'Sem vencimento definido',vencida:false};
  const d=diasEntre(hoje(),fim);
  if(d<0) return {texto:`Venceu em ${dataBR(fim)} (há ${plural(-d,'dia','dias')})`,vencida:true};
  return {texto:`Válida até ${dataBR(fim)} (${d===0?'vence hoje':plural(d,'dia','dias')})`,vencida:false};
}

function resumoAuditoria(a){
  const antes=a.before_data||{}, depois=a.after_data||{};
  const motivo=depois.reason?` · motivo: ${depois.reason}`:'';
  if(a.action==='subscription_renewed'){
    const encurtou=antes.current_period_end&&depois.current_period_end&&String(depois.current_period_end)<String(antes.current_period_end);
    return `${rotuloDb(antes.status)} → ${depois.status==='active'?'Ativa':'Trial'}, vencimento ${dataBR(antes.current_period_end)} → ${dataBR(depois.current_period_end)}${encurtou?' (período encurtado)':''}${motivo}`;
  }
  if(a.action==='subscription_canceled') return `${rotuloDb(antes.status)} → Cancelada · dados preservados${motivo}`;
  if(a.action==='subscription_canceled_by_owner') return `${rotuloDb(antes.status)} → Cancelada pelo proprietário`;
  if(a.action==='subscription_reactivated_by_owner') return `Cancelada → ${rotuloDb(depois.status)} pelo proprietário`;
  if(a.action==='subscription_plan_changed') return `${antes.plan||'—'} ${brl(antes.amount)} → ${depois.plan||'—'} ${brl(depois.amount)}${motivo}`;
  if(a.action==='subscription_status_changed') return `${rotuloDb(antes.status)} → ${rotuloDb(depois.status)}`;
  if(a.action==='beta_invite_created') return `${depois.email||'—'} · válido até ${depois.expires_at?dataBR(isoLocal(new Date(depois.expires_at))):'—'}`;
  if(a.action==='beta_invite_revoked') return antes.email||'';
  return '';
}

/* B8: telefone e WhatsApp comerciais cadastrados, com link para ligar ou abrir a conversa. */
function contatos(telefone, whatsapp){
  const tel=digitos(telefone), wa=linkWhatsApp(whatsapp);
  if(!tel&&!wa) return <p className="text-xs text-slate-400 mt-0.5">Sem telefone ou WhatsApp cadastrado</p>;
  return <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap gap-x-3 gap-y-1">
    {tel&&<a href={`tel:+${tel.length<=11?`55${tel}`:tel}`} className="underline decoration-slate-300 hover:text-slate-800">Tel. {telefone}</a>}
    {wa&&<a href={wa} target="_blank" rel="noopener noreferrer" className="underline decoration-slate-300 hover:text-slate-800">WhatsApp {whatsapp}</a>}
  </p>;
}

/* Gerenciar a assinatura de uma empresa: cobrança manual, sem gateway. Tudo passa por RPC com MFA e auditoria. */
export function GerenciarAssinatura({ empresa, aoSalvar }){
  const s=empresa.assinatura;
  const base=s?.fim&&s.fim>hoje()?s.fim:hoje();
  const [fim,setFim]=useState(somarDias(base,30));
  const [statusNovo,setStatusNovo]=useState(s?.status==='trial'?'trial':'active');
  const [motivoRenovacao,setMotivoRenovacao]=useState('');
  const [confirmaEncurtar,setConfirmaEncurtar]=useState(false);
  const [plano,setPlano]=useState(s?.plano||'');
  const [valor,setValor]=useState(s?.valor==null?'':Number(s.valor).toFixed(2).replace('.',','));
  const [motivoPlano,setMotivoPlano]=useState('');
  const [confirmarSuspensao,setConfirmarSuspensao]=useState(false);
  const [confirmarCancelamento,setConfirmarCancelamento]=useState(false);
  const [motivoCancelamento,setMotivoCancelamento]=useState('');
  const [ocupado,setOcupado]=useState(null);
  const [erro,setErro]=useState(null);
  const [aviso,setAviso]=useState(null);
  const executar=async(qual,fn,ok,migration)=>{setOcupado(qual);setErro(null);setAviso(null);try{await fn();setAviso(ok);await aoSalvar();return true;}catch(e){setErro(mensagemRpc(e,migration));return false;}finally{setOcupado(null);}};
  const vencida=validade(s?.fim).vencida;
  const pausada=s?.status==='suspensa'||s?.status==='cancelada';
  // B4: novo vencimento antes do atual (ainda vigente) encurta o período já concedido; exige confirmação explícita.
  const encurta=Boolean(fim&&s?.fim&&!vencida&&fim<s.fim);
  const diasPerdidos=encurta?diasEntre(fim,s.fim):0;
  return <div className="mt-4 rounded-xl bg-slate-50 ring-1 ring-slate-200/70 p-4 space-y-5" aria-label={`Assinatura de ${empresa.nome}`}>
    {erro&&<p role="alert" className="rounded-lg bg-rose-50 ring-1 ring-rose-200 text-rose-800 px-3 py-2 text-sm">{erro}</p>}
    {aviso&&<p role="status" className="rounded-lg bg-emerald-50 ring-1 ring-emerald-200 text-emerald-900 px-3 py-2 text-sm">{aviso}</p>}
    <form onSubmit={(e)=>{e.preventDefault();if(encurta&&!confirmaEncurtar) return;executar('renovar',()=>renovarAssinaturaDB(empresa.id,fim,statusNovo,motivoRenovacao.trim()),`Renovação registrada: ${empresa.nome} ${statusNovo==='active'?'ativa':'em trial'} até ${dataBR(fim)}.`).then((ok)=>{if(ok) setConfirmaEncurtar(false);});}} className="space-y-3">
      <p className="text-sm font-semibold">Renovar ou estender período</p>
      <p className="text-xs text-slate-500">Define o novo vencimento e também reativa assinatura vencida. A renovação não comprova pagamento: confira o recebimento (Pix, boleto, transferência) antes e descreva no motivo.</p>
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="block text-xs text-slate-600">Novo vencimento<input type="date" className={campo} value={fim} min={hoje()} max={somarDias(hoje(),400)} onChange={(e)=>{setFim(e.target.value);setConfirmaEncurtar(false);}} /></label>
        <label className="block text-xs text-slate-600">Situação<select className={campo} value={statusNovo} onChange={(e)=>setStatusNovo(e.target.value)}><option value="active">Ativa (assinatura contratada)</option><option value="trial">Trial (teste grátis)</option></select></label>
      </div>
      <label className="block text-xs text-slate-600">Motivo (fica na auditoria)<input className={campo} value={motivoRenovacao} maxLength={500} onChange={(e)=>setMotivoRenovacao(e.target.value)} placeholder="Ex.: mensalidade de dezembro; Pix conferido no extrato em 02/12" /></label>
      {encurta&&<div role="alert" className="rounded-lg bg-amber-50 ring-1 ring-amber-200 text-amber-900 px-3 py-2 text-sm space-y-2">
        <p>O novo vencimento ({dataBR(fim)}) é anterior ao atual ({dataBR(s.fim)}): a empresa perde {plural(diasPerdidos,'dia','dias')} do período já concedido.</p>
        <label className="flex items-start gap-2 text-xs font-medium"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={confirmaEncurtar} onChange={(e)=>setConfirmaEncurtar(e.target.checked)} />Confirmo que quero encurtar o período desta assinatura.</label>
      </div>}
      <button type="submit" disabled={ocupado!==null||motivoRenovacao.trim().length<3||!fim||(encurta&&!confirmaEncurtar)} className="min-h-11 rounded-lg bg-teal-700 text-white px-4 text-sm font-medium disabled:opacity-40">{ocupado==='renovar'?'Salvando…':encurta?'Encurtar período':'Salvar renovação'}</button>
    </form>
    <form onSubmit={(e)=>{e.preventDefault();executar('plano',()=>definirPlanoDB(empresa.id,plano.trim(),Number(String(valor).replace(',','.')),motivoPlano.trim()),`Plano de ${empresa.nome}: ${plano.trim()}, ${brl(Number(String(valor).replace(',','.')))}/mês.`);}} className="space-y-3 border-t border-slate-200 pt-4">
      <p className="text-sm font-semibold">Plano e valor mensal</p>
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="block text-xs text-slate-600">Plano<input className={campo} value={plano} maxLength={80} onChange={(e)=>setPlano(e.target.value)} /></label>
        <label className="block text-xs text-slate-600">Valor mensal (R$)<input className={campo} inputMode="decimal" value={valor} onChange={(e)=>setValor(e.target.value)} /></label>
      </div>
      <label className="block text-xs text-slate-600">Motivo (fica na auditoria)<input className={campo} value={motivoPlano} maxLength={500} onChange={(e)=>setMotivoPlano(e.target.value)} placeholder="Ex.: preço de fundador para os 10 primeiros clientes" /></label>
      <button type="submit" disabled={ocupado!==null||motivoPlano.trim().length<3||plano.trim().length<2||!String(valor).trim()} className="min-h-11 rounded-lg bg-slate-900 text-white px-4 text-sm font-medium disabled:opacity-40">{ocupado==='plano'?'Salvando…':'Salvar plano'}</button>
    </form>
    <div className="space-y-2 border-t border-slate-200 pt-4">
      <p className="text-sm font-semibold">Acesso</p>
      {pausada
        ?(vencida
          ?<p className="text-xs text-slate-500">Período vencido: para reativar, registre a renovação acima com o novo vencimento.</p>
          :<button disabled={ocupado!==null} onClick={()=>executar('reativar',()=>mudarStatusPlataformaDB(empresa.id,'ativa'),`${empresa.nome} reativada.`)} className="min-h-11 rounded-lg bg-teal-700 text-white px-4 text-sm font-medium disabled:opacity-50">Reativar</button>)
        :(confirmarSuspensao
          ?<div className="flex flex-wrap items-center gap-2"><span className="text-xs text-slate-600">O proprietário e a equipe passam a ver só a tela de assinatura (“Acesso suspenso”) e não usam o app até reativar. Nenhum dado é apagado.</span><button disabled={ocupado!==null} onClick={()=>executar('suspender',()=>mudarStatusPlataformaDB(empresa.id,'suspensa'),`${empresa.nome} suspensa.`).then(()=>setConfirmarSuspensao(false))} className="min-h-11 rounded-lg bg-orange-600 text-white px-4 text-sm font-medium disabled:opacity-50">Confirmar suspensão</button><button onClick={()=>setConfirmarSuspensao(false)} className="min-h-11 rounded-lg px-3 text-sm text-slate-600">Cancelar</button></div>
          :<>{vencida&&<p className="text-xs text-slate-500">Esta assinatura já venceu: a empresa já está bloqueada com o aviso “Pagamento pendente”. Para cobrar, registre a renovação acima. Suspender depois do vencimento troca esse aviso pelo de fim de teste.</p>}<button disabled={ocupado!==null} onClick={()=>setConfirmarSuspensao(true)} className="min-h-11 rounded-lg bg-slate-100 text-slate-700 px-4 text-sm font-medium disabled:opacity-50">Suspender</button></>)}
      {s?.status!=='cancelada'&&(confirmarCancelamento
        ?<form onSubmit={(e)=>{e.preventDefault();executar('cancelar',()=>cancelarAssinaturaPlataformaDB(empresa.id,motivoCancelamento.trim()),`Assinatura de ${empresa.nome} cancelada. Dados preservados.`,'0121').then((ok)=>{if(ok){setConfirmarCancelamento(false);setMotivoCancelamento('');}});}} className="rounded-lg bg-rose-50 ring-1 ring-rose-200 p-3 space-y-2" aria-label="Confirmar cancelamento">
          <p className="text-xs text-rose-900">Cancelar encerra o acesso do proprietário e da equipe ao app. Clientes, documentos, financeiro e histórico ficam preservados. Só a ZiisTec reativa: o proprietário não desfaz este cancelamento.</p>
          <label className="block text-xs text-slate-700">Motivo do cancelamento (obrigatório, fica na auditoria)<input className={campo} value={motivoCancelamento} maxLength={500} onChange={(e)=>setMotivoCancelamento(e.target.value)} placeholder="Ex.: cliente pediu encerramento em 08/12" /></label>
          <div className="flex flex-wrap gap-2"><button type="submit" disabled={ocupado!==null||motivoCancelamento.trim().length<3} className="min-h-11 rounded-lg bg-rose-700 text-white px-4 text-sm font-medium disabled:opacity-40">{ocupado==='cancelar'?'Cancelando…':'Confirmar cancelamento'}</button><button type="button" onClick={()=>{setConfirmarCancelamento(false);setMotivoCancelamento('');}} className="min-h-11 rounded-lg px-3 text-sm text-slate-600">Voltar</button></div>
        </form>
        :<button disabled={ocupado!==null} onClick={()=>setConfirmarCancelamento(true)} className="min-h-11 rounded-lg bg-white ring-1 ring-rose-200 text-rose-700 px-4 text-sm font-medium disabled:opacity-50">Cancelar assinatura</button>)}
    </div>
  </div>;
}

export default function PlatformAdmin({ perfil, sair }){
  const [dados,setDados]=useState({empresas:[],auditoria:[],usoDisponivel:true,usoMotivo:null});
  const [busca,setBusca]=useState('');
  const [filtro,setFiltro]=useState('todas');
  const [aberta,setAberta]=useState(null);
  const [erro,setErro]=useState(null);
  const [aba,setAba]=useState('empresas');
  const carregar=async()=>{try{setErro(null);setDados(await carregarPlataformaDB());}catch(e){setErro(mensagemErro(e));}};
  useEffect(()=>{carregar();},[]);
  const statusDe=(e)=>e.assinatura?.status||'sem';
  const lista=useMemo(()=>dados.empresas
    .filter(e=>filtro==='todas'||statusDe(e)===filtro||(filtro==='suspensa'&&statusDe(e)==='cancelada'))
    .filter(e=>(e.nome+' '+e.responsavel+' '+e.email+' '+digitos(e.telefone)+' '+digitos(e.whatsapp)).toLowerCase().includes(busca.toLowerCase())),[dados.empresas,busca,filtro]);
  const contar=(st)=>dados.empresas.filter(e=>statusDe(e)===st).length;
  const ativas=contar('ativa');
  const trials=contar('trial');
  const pendentes=contar('pendente');
  const suspensas=contar('suspensa')+contar('cancelada');
  // Receita mensal contratada: soma das mensalidades das assinaturas ativas no período. Não é receita recebida (a
  // renovação não comprova pagamento) e trial nunca entra. A separação da empresa interna depende da 0119 (Cliente Zero).
  const mrr=dados.empresas.filter(e=>e.assinatura?.status==='ativa').reduce((t,e)=>t+Number(e.assinatura?.valor||0),0);
  const nomeEmpresa=new Map(dados.empresas.map(e=>[e.id,e.nome]));
  return <div className="min-h-screen bg-slate-50 text-slate-900 font-sans">
    <header className="h-14 bg-slate-900 text-white px-4 sm:px-8 flex items-center justify-between"><div className="flex items-center gap-2.5"><div className="w-8 h-8 rounded-xl bg-teal-500 text-slate-900 grid place-items-center font-bold">Z</div><div><p className="font-semibold text-sm">ZiisTec · plataforma</p><p className="text-[11px] text-slate-400">{perfil?.email}</p></div></div><button onClick={sair} className="text-sm text-slate-300 hover:text-white">Sair</button></header>
    <main className="max-w-6xl mx-auto px-4 sm:px-8 py-8">
      <div className="mb-6"><h1 className="text-2xl font-semibold tracking-tight">Administração da plataforma</h1><p className="text-sm text-slate-500 mt-1">Contas e assinaturas. Este painel não consulta clientes, orçamentos, OS ou financeiro interno das empresas.</p></div>
      <div className="mb-6 inline-flex rounded-xl bg-white ring-1 ring-slate-200/70 p-1" role="tablist" aria-label="Área administrativa">{[['empresas','Empresas'],['convites','Convites']].map(([k,l])=><button key={k} role="tab" aria-selected={aba===k} onClick={()=>setAba(k)} className={`min-h-11 rounded-lg px-4 text-sm font-medium ${aba===k?'bg-slate-900 text-white':'text-slate-600 hover:bg-slate-50'}`}>{l}</button>)}</div>
      {aba==='convites'?<PlatformBetaInvites />:<>
      {erro&&<div className="mb-5 rounded-xl bg-rose-50 ring-1 ring-rose-200 text-rose-800 px-4 py-3 text-sm">{erro}</div>}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3 mb-6">{[['Empresas',dados.empresas.length],['Ativas',ativas],['Em trial',trials],['Pagamento pendente',pendentes],['Suspensas',suspensas],['Receita mensal contratada',brl(mrr)]].map(([k,v])=><div key={k} className="bg-white rounded-2xl ring-1 ring-slate-200/70 p-5"><p className="text-xs text-slate-500">{k}</p><p className="text-xl font-semibold mt-1">{v}</p></div>)}</div>
      <p className="-mt-3 mb-6 text-xs text-slate-500">Ativas são assinantes no período; trial não entra na receita. Receita contratada é a soma das mensalidades das ativas e não confirma recebimento. A empresa interna (Cliente Zero) sai desses totais quando a 0119 for publicada.</p>
      {!dados.usoDisponivel&&<p className="mb-4 rounded-xl bg-amber-50 ring-1 ring-amber-200 text-amber-900 px-4 py-3 text-sm">{dados.usoMotivo==='migration'?'Uso de PDF e IA aparece depois que a migration 0118 for aplicada neste banco.':'Não foi possível carregar o uso de PDF e IA agora.'}</p>}
      <div className="flex flex-col lg:flex-row lg:items-center gap-3 mb-5">
        <input value={busca} onChange={e=>setBusca(e.target.value)} placeholder="Buscar empresa, responsável ou e-mail" className="w-full max-w-md rounded-xl bg-white ring-1 ring-slate-200 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-teal-600" />
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar por situação">{FILTROS.map(([k,l])=><button key={k} aria-pressed={filtro===k} onClick={()=>setFiltro(k)} className={`min-h-11 rounded-full px-3.5 text-xs font-medium ring-1 ${filtro===k?'bg-slate-900 text-white ring-slate-900':'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50'}`}>{l}</button>)}</div>
      </div>
      <div className="bg-white rounded-2xl ring-1 ring-slate-200/70 overflow-hidden divide-y divide-slate-100">
        {lista.length===0?<p className="p-6 text-sm text-slate-500">Nenhuma empresa encontrada.</p>:lista.map(e=>{const v=validade(e.assinatura?.fim);return <div key={e.id} className="p-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="font-medium truncate">{e.nome}</p>
              <p className="text-sm text-slate-500 truncate">{e.responsavel||'Sem responsável'} · {e.email||'sem e-mail'}</p>
              {contatos(e.telefone,e.whatsapp)}
              <p className="text-xs text-slate-400 mt-1">{plural(e.proprietarios,'proprietário','proprietários')} · {plural(e.tecnicos,'técnico','técnicos')} · desde {dataBR(e.criadaEm)}{e.ultimoAcesso?` · último acesso ${dataBR(e.ultimoAcesso)}`:''}</p>
              {e.uso&&<p className="text-xs text-slate-400 mt-0.5">PDFs: {e.uso.pdfsHoje} nas últimas 24 h (limite {LIMITE_PDF_DIA}/dia por usuário) · {e.uso.pdfs30} em 30 dias · IA: {e.uso.ia30} em 30 dias</p>}
            </div>
            <div className="flex flex-col md:items-end gap-1.5">
              <div className="flex flex-wrap items-center gap-2 md:justify-end">{e.assinatura?<><span className="text-sm text-slate-500">{e.assinatura.plano||'Sem plano'} · {brl(e.assinatura.valor)}/mês</span><span className={`rounded-full px-2.5 py-1 text-xs font-medium ${badge[e.assinatura.status]||badge.cancelada}`}>{label[e.assinatura.status]||e.assinatura.status}</span></>:<span className="text-xs text-slate-400">Sem assinatura</span>}</div>
              {e.assinatura&&<p className={`text-xs ${v.vencida?'text-rose-700 font-medium':'text-slate-500'}`}>{v.texto}</p>}
              {e.assinatura&&<button aria-expanded={aberta===e.id} onClick={()=>setAberta(aberta===e.id?null:e.id)} className="min-h-11 rounded-lg bg-slate-100 text-slate-700 px-3 text-xs font-medium hover:bg-slate-200">{aberta===e.id?'Fechar':'Gerenciar assinatura'}</button>}
            </div>
          </div>
          {aberta===e.id&&<GerenciarAssinatura empresa={e} aoSalvar={carregar} />}
        </div>;})}
      </div>
      </>}
      <section className="mt-8"><h2 className="text-base font-semibold mb-3">Últimas intervenções administrativas</h2><div className="bg-white rounded-2xl ring-1 ring-slate-200/70 divide-y divide-slate-100">{dados.auditoria.length===0?<p className="p-5 text-sm text-slate-500">Nenhuma intervenção registrada.</p>:dados.auditoria.slice(0,15).map(a=><div key={a.id} className="px-5 py-3 text-sm"><p><span className="font-medium">{ACOES[a.action]||a.action}</span><span className="text-slate-500"> · {(a.company_id?nomeEmpresa.get(a.company_id)||'empresa':'Convites')} · {new Date(a.created_at).toLocaleString('pt-BR')}</span></p>{resumoAuditoria(a)&&<p className="text-xs text-slate-500 mt-0.5">{resumoAuditoria(a)}</p>}</div>)}</div></section>
    </main>
  </div>;
}
