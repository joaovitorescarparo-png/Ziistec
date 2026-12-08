-- 0122 · O técnico deixa de ler plano e valor da assinatura (B7).
--
-- Antes: p_subs_select liberava a linha inteira de public.subscriptions a qualquer membro ativo. O app do técnico só
-- precisa saber se a empresa está liberada e até quando, mas pela Data API ele lia também plano, valor mensal e os
-- identificadores do provedor.
-- Mesmo padrão da 0105 (o técnico não lê o dado bruto; recebe uma projeção que o banco monta pelo papel):
-- 1. p_subs_select: só proprietário ativo e admin da plataforma leem a linha bruta (como antes, para eles).
-- 2. zt_company_subscription(p_company): para qualquer membro ativo devolve situação, período e cancelamento; plano e
--    valor só para proprietário/admin. Membro desativado ou de outra empresa recebe 42501.
-- Nenhuma escrita, cobrança, regra de vencimento ou dado muda. O gate de escrita continua SECURITY DEFINER.
--
-- Ordem de publicação: primeiro o frontend desta versão (usa a RPC e, sem ela, cai no select antigo), depois esta
-- migration. O frontend antigo continua funcionando para o proprietário; para o técnico ele passaria a não receber
-- a assinatura e deixaria de mostrar a tela de bloqueio (a escrita segue bloqueada no banco).
-- Guarda: recusa aplicar se p_subs_select não estiver como na 0029 (a 0119 pode ter mudado a policy).
-- Rollback: supabase/rollback/0122_subscription_member_projection_rollback.sql.

do $guard$
declare v_qual text;
begin
  select pg_get_expr(p.polqual,p.polrelid) into v_qual
    from pg_policy p where p.polrelid='public.subscriptions'::regclass and p.polname='p_subs_select';
  if v_qual is distinct from '(zt_is_member(company_id) OR zt_is_platform_admin())' then
    raise exception '0122: p_subs_select diverge da 0029 (%); refazer a 0122 sobre a versao atual (0119?)', coalesce(v_qual,'ausente');
  end if;
end
$guard$;

alter policy p_subs_select on public.subscriptions
  using (public.zt_is_owner(company_id) or public.zt_is_platform_admin());

create or replace function public.zt_company_subscription(p_company uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path=''
as $$
declare
  v_uid uuid:=auth.uid();
  v_full boolean;
  v_sub public.subscriptions%rowtype;
begin
  if v_uid is null then raise exception 'Não autenticado' using errcode='28000'; end if;
  if p_company is null then raise exception 'Empresa obrigatória' using errcode='22023'; end if;
  v_full:=public.zt_is_owner(p_company) or public.zt_is_platform_admin();
  if not (v_full or public.zt_is_member(p_company)) then
    raise exception 'Acesso negado' using errcode='42501';
  end if;

  select s.* into v_sub from public.subscriptions s where s.company_id=p_company;
  if not found then return null; end if;

  return jsonb_build_object(
      'id',v_sub.id,'company_id',v_sub.company_id,'status',v_sub.status,
      'current_period_start',v_sub.current_period_start,'current_period_end',v_sub.current_period_end,
      'canceled_at',v_sub.canceled_at)
    || case when v_full then jsonb_build_object('plan',v_sub.plan,'amount',v_sub.amount) else '{}'::jsonb end;
end;
$$;

revoke all on function public.zt_company_subscription(uuid) from public, anon;
grant execute on function public.zt_company_subscription(uuid) to authenticated;
comment on function public.zt_company_subscription(uuid) is
  'Assinatura da empresa para o app: situação e período a qualquer membro ativo; plano e valor só a proprietário/admin.';
