import { supabase } from './supabase';
import { statusEfetivoAssinatura } from './subscriptionDisplay';
import { dataLocalISO, hojeComercialISO } from './dates';

const check=(r)=>{if(r?.error) throw r.error; return r?.data;};
const statusFromDb={trial:'trial',active:'ativa',past_due:'pendente',suspended:'suspensa',canceled:'cancelada'};

/* RPC ainda não criada neste banco (migration 0118 não aplicada): a tela avisa em vez de quebrar. */
export const funcaoAusente=(e)=>e?.code==='PGRST202'||e?.code==='42883'||/Could not find the function|does not exist/i.test(String(e?.message||''));

export async function carregarPlataformaDB(){
  const [companies,subs,members,profiles,audit]=await Promise.all([
    supabase.from('companies').select('id,name,trade_name,owner_name,email,phone,whatsapp,created_at').order('created_at',{ascending:false}),
    supabase.from('subscriptions').select('*').order('created_at',{ascending:false}),
    supabase.from('company_members').select('id,company_id,user_id,role,status,created_at').eq('status','active'),
    supabase.from('profiles').select('id,full_name,email,phone,last_seen_at,is_platform_admin'),
    supabase.from('platform_audit_logs').select('*').order('created_at',{ascending:false}).limit(30),
  ]);
  [companies,subs,members,profiles,audit].forEach(check);
  // Uso agregado (0118): só contagens. Falha aqui não derruba o painel; a tela mostra o motivo.
  const usoResp=await supabase.rpc('zt_platform_company_usage');
  const usoDisponivel=!usoResp.error;
  const uso=new Map((usoResp.data||[]).map(u=>[u.company_id,u]));
  const ps=new Map((profiles.data||[]).map(p=>[p.id,p]));
  const ss=new Map((subs.data||[]).map(s=>[s.company_id,s]));
  const empresas=(companies.data||[]).map(c=>{
    const ms=(members.data||[]).filter(m=>m.company_id===c.id);
    const owner=ms.find(m=>m.role==='owner');
    const p=owner?ps.get(owner.user_id):null;
    const s=ss.get(c.id)||null;
    const u=uso.get(c.id)||null;
    return {
      id:c.id,nome:c.trade_name||c.name,responsavel:p?.full_name||c.owner_name||'',email:p?.email||c.email||'',telefone:c.phone||p?.phone||'',whatsapp:c.whatsapp||'',
      criadaEm:c.created_at?dataLocalISO(c.created_at):'',ultimoAcesso:(u?.ultimo_acesso||p?.last_seen_at)?dataLocalISO(u?.ultimo_acesso||p?.last_seen_at):null,usuarios:ms.length,
      proprietarios:ms.filter(m=>m.role==='owner').length,tecnicos:ms.filter(m=>m.role==='technician').length,
      uso:u?{pdfsHoje:Number(u.pdfs_hoje||0),pdfs30:Number(u.pdfs_30_dias||0),ia30:Number(u.ia_30_dias||0)}:null,
      // Situação efetiva no dia comercial (Brasília, como o banco): vencida sem refresh aparece como pendente/teste
      // encerrado (fora de Ativas e do MRR); o último dia de validade ainda conta como ativo.
      assinatura:s?{id:s.id,status:statusFromDb[statusEfetivoAssinatura(s.status,s.current_period_end,hojeComercialISO())]||s.status,valor:Number(s.amount||0),plano:s.plan||'',inicio:s.current_period_start,fim:s.current_period_end}:null,
    };
  });
  return {empresas,auditoria:audit.data||[],usoDisponivel,usoMotivo:usoDisponivel?null:(funcaoAusente(usoResp.error)?'migration':'erro')};
}

/* Cobrança manual: renovação (trial ou ativa, novo vencimento, motivo). RPC 0098, com auditoria. A renovação registra o
   período; ela não comprova pagamento (o motivo é texto livre do operador). */
export async function renovarAssinaturaDB(companyId,fim,status,motivo){
  return check(await supabase.rpc('zt_platform_renew_subscription',{p_company:companyId,p_period_end:fim,p_status:status==='trial'?'trial':'active',p_reason:motivo}));
}

/* Plano e valor mensal combinados com o cliente (RPC 0118, com motivo e auditoria). */
export async function definirPlanoDB(companyId,plano,valor,motivo){
  return check(await supabase.rpc('zt_platform_set_subscription_plan',{p_company:companyId,p_plan:plano,p_amount:valor,p_reason:motivo}));
}

/* Cancelamento pela ZiisTec (RPC 0121): motivo obrigatório e auditado, dados e período preservados. Só a ZiisTec reativa. */
export async function cancelarAssinaturaPlataformaDB(companyId,motivo){
  return check(await supabase.rpc('zt_platform_cancel_subscription',{p_company:companyId,p_reason:motivo}));
}

export async function mudarStatusPlataformaDB(companyId,status){
  const toDb={ativa:'active',suspensa:'suspended',cancelada:'canceled'};
  const db=toDb[status]||status;
  check(await supabase.rpc('zt_platform_set_subscription_status',{p_company:companyId,p_status:db}));
}

/* Convites de proprietário: as três RPCs exigem administrador da plataforma com MFA no servidor. */
export async function listarConvitesBetaDB(){
  return check(await supabase.rpc('zt_platform_list_beta_invites'))||[];
}

export async function criarConviteBetaDB(email,dias){
  return check(await supabase.rpc('zt_platform_create_beta_invite',{p_email:email,p_valid_days:dias}));
}

export async function revogarConviteBetaDB(inviteId){
  return check(await supabase.rpc('zt_platform_revoke_beta_invite',{p_invite:inviteId}));
}
