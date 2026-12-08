-- 0121 · Cancelamento administrativo com motivo (B5) e fim do contorno de suspensão/cancelamento pelo proprietário.
--
-- Falha corrigida (existe desde a 0007, inclusive em Production em 08/12/2026): o proprietário saía de uma suspensão
-- ou de um cancelamento feito pela ZiisTec chamando zt_cancel_subscription (aceitava qualquer status) e depois
-- zt_reactivate_subscription (cancelada + período vigente -> trial). A escrita voltava sem a ZiisTec.
--
-- O que muda (somente funções; nenhuma tabela, coluna, policy ou dado):
-- 1. zt_cancel_subscription (proprietário): cancela só trial/active; já cancelada repete a resposta; suspensa ou
--    pendente recebe 42501. Registra subscription_canceled_by_owner em platform_audit_logs com o canceled_at exato.
-- 2. zt_reactivate_subscription (proprietário): desfaz só o próprio cancelamento, isto é, exige o registro
--    subscription_canceled_by_owner com o mesmo canceled_at da assinatura. Cancelamento pela ZiisTec (ou anterior a
--    esta migration, sem registro: 0 casos em Production em 08/12/2026) só a ZiisTec reativa. A reativação é registrada.
-- 3. zt_platform_cancel_subscription (admin com MFA): motivo obrigatório (3 a 500), status canceled, período e dados
--    preservados, auditoria subscription_canceled com antes/depois; repetir a chamada não duplica o registro.
--
-- Guarda de dependência: recusa aplicar se as funções do proprietário divergirem do estado esperado (cancelamento da
-- 0118, reativação da 0120). Se a 0119 mudar alguma delas, esta migration precisa ser refeita sobre a versão da 0119.
-- Rollback: supabase/rollback/0121_subscription_admin_controls_rollback.sql (reverter a 0121 antes da 0120).

do $guard$
declare
  r record;
  v_fp text;
begin
  for r in select * from (values
    ('zt_private','zt_cancel_subscription','0dfba2f8c7bcea9fd1ce609033e660d5'),
    ('zt_private','zt_reactivate_subscription','3b6c5ba745abe2dee05961a7402c821c')
  ) as t(sch, fn, fp)
  loop
    select md5(regexp_replace(p.prosrc,'\s+','','g')) into v_fp
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
     where n.nspname=r.sch and p.proname=r.fn;
    if v_fp is distinct from r.fp then
      raise exception '0121: %.% diverge do estado esperado (impressao %); aplicar a 0120 antes ou refazer a 0121 (0119?)', r.sch, r.fn, coalesce(v_fp,'ausente');
    end if;
  end loop;
  if to_regprocedure('zt_private.zt_business_today()') is null then
    raise exception '0121: zt_private.zt_business_today() ausente; aplicar a 0120 antes';
  end if;
end
$guard$;

-- 1) Proprietário cancela só uma assinatura que está liberada; suspensão e pendência ficam com a ZiisTec.
create or replace function zt_private.zt_cancel_subscription(p_company uuid)
 returns public.zt_sub_status
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_sub public.subscriptions; v_at timestamptz:=clock_timestamp();
begin
  if auth.uid() is null then raise exception 'Não autenticado' using errcode='28000'; end if;
  if not public.zt_is_owner(p_company) then raise exception 'Somente o proprietário pode cancelar a assinatura' using errcode='42501'; end if;
  select * into v_sub from public.subscriptions where company_id=p_company for update;
  if v_sub.id is null then raise exception 'Assinatura não encontrada' using errcode='P0002'; end if;
  if v_sub.status='canceled' then return v_sub.status; end if;
  if v_sub.status not in ('trial','active') then
    raise exception 'A assinatura está suspensa ou com pagamento pendente. Fale com a ZiisTec.' using errcode='42501';
  end if;
  update public.subscriptions set status='canceled', canceled_at=v_at where id=v_sub.id;
  insert into public.platform_audit_logs(actor_id,company_id,action,before_data,after_data)
  values(auth.uid(),p_company,'subscription_canceled_by_owner',
    jsonb_build_object('status',v_sub.status,'current_period_end',v_sub.current_period_end),
    jsonb_build_object('status','canceled','canceled_at',v_at));
  return 'canceled'::public.zt_sub_status;
end $function$;

-- 2) Proprietário desfaz só o próprio cancelamento (registro com o mesmo canceled_at).
create or replace function zt_private.zt_reactivate_subscription(p_company uuid)
 returns public.zt_sub_status
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_sub public.subscriptions; v_new public.zt_sub_status;
begin
  if auth.uid() is null then raise exception 'Não autenticado' using errcode='28000'; end if;
  if not public.zt_is_owner(p_company) then raise exception 'Somente o proprietário pode reativar a assinatura' using errcode='42501'; end if;
  select * into v_sub from public.subscriptions where company_id=p_company for update;
  if v_sub.id is null then raise exception 'Assinatura não encontrada' using errcode='P0002'; end if;
  if v_sub.status <> 'canceled' then return v_sub.status; end if;
  if v_sub.canceled_at is null or not exists (
    select 1 from public.platform_audit_logs a
     where a.company_id=p_company and a.action='subscription_canceled_by_owner'
       and (a.after_data->>'canceled_at')::timestamptz=v_sub.canceled_at) then
    raise exception 'Esta assinatura foi cancelada pela ZiisTec. Fale com a ZiisTec para reativar.' using errcode='42501';
  end if;
  if v_sub.current_period_end is null or v_sub.current_period_end < zt_private.zt_business_today() then
    raise exception 'Seu período terminou. A reativação agora depende de uma nova cobrança.' using errcode='42501';
  end if;
  v_new := case when v_sub.provider_subscription_id is null then 'trial'::public.zt_sub_status else 'active'::public.zt_sub_status end;
  update public.subscriptions set status=v_new, canceled_at=null where id=v_sub.id;
  insert into public.platform_audit_logs(actor_id,company_id,action,before_data,after_data)
  values(auth.uid(),p_company,'subscription_reactivated_by_owner',
    jsonb_build_object('status','canceled','canceled_at',v_sub.canceled_at),
    jsonb_build_object('status',v_new));
  return v_new;
end $function$;

-- 3) Cancelamento pela ZiisTec: motivo obrigatório, dados e período preservados, auditoria com antes/depois.
create or replace function public.zt_platform_cancel_subscription(p_company uuid, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path=''
as $$
declare
  v_uid uuid:=auth.uid();
  v_reason text:=nullif(btrim(coalesce(p_reason,'')),'');
  v_before public.subscriptions%rowtype;
  v_at timestamptz:=clock_timestamp();
begin
  if v_uid is null then raise exception 'Não autenticado' using errcode='28000'; end if;
  if not public.zt_is_platform_admin() then
    raise exception 'Acesso administrativo necessário' using errcode='42501';
  end if;
  if p_company is null then raise exception 'Empresa obrigatória' using errcode='22023'; end if;
  if v_reason is null or char_length(v_reason)<3 or char_length(v_reason)>500 then
    raise exception 'Informe o motivo do cancelamento (3 a 500 caracteres)' using errcode='22023';
  end if;

  select s.* into v_before from public.subscriptions s where s.company_id=p_company for update;
  if not found then raise exception 'Assinatura não encontrada' using errcode='P0002'; end if;

  -- Repetição (retry, duplo clique): já cancelada pela ZiisTec com este canceled_at. Nada muda.
  if v_before.status='canceled' and exists (
    select 1 from public.platform_audit_logs a
     where a.company_id=p_company and a.action='subscription_canceled'
       and (a.after_data->>'canceled_at')::timestamptz=v_before.canceled_at) then
    return jsonb_build_object('company_id',p_company,'status','canceled','canceled_at',v_before.canceled_at,
      'current_period_end',v_before.current_period_end,'changed',false);
  end if;

  update public.subscriptions set status='canceled', canceled_at=v_at where company_id=p_company;

  insert into public.platform_audit_logs(actor_id,company_id,action,before_data,after_data)
  values(v_uid,p_company,'subscription_canceled',
    jsonb_build_object('status',v_before.status,'current_period_start',v_before.current_period_start,
      'current_period_end',v_before.current_period_end,'canceled_at',v_before.canceled_at),
    jsonb_build_object('status','canceled','canceled_at',v_at,'reason',v_reason));

  return jsonb_build_object('company_id',p_company,'status','canceled','canceled_at',v_at,
    'current_period_end',v_before.current_period_end,'changed',true);
end;
$$;

revoke all on function public.zt_platform_cancel_subscription(uuid,text) from public, anon;
grant execute on function public.zt_platform_cancel_subscription(uuid,text) to authenticated;
comment on function public.zt_platform_cancel_subscription(uuid,text) is
  'Admin da plataforma (MFA): cancela a assinatura com motivo auditado, sem apagar dados. Só a ZiisTec reativa.';
