-- 0118 · Administração comercial da plataforma (primeiros clientes pagantes, cobrança manual).
--
-- Duas RPCs, só para o administrador da plataforma com MFA (zt_is_platform_admin exige aal2):
--   1) zt_platform_set_subscription_plan: plano e valor mensal da assinatura, com motivo obrigatório e
--      auditoria em platform_audit_logs. Não mexe em status, período, provedor nem em dados da empresa.
--      (Status e período continuam com zt_platform_set_subscription_status e zt_platform_renew_subscription.)
--   2) zt_platform_company_usage: uso agregado por empresa para acompanhar limites (PDFs hoje e em 30 dias,
--      IA em 30 dias, membros ativos por papel, último acesso). Só contagens: nenhum cliente, orçamento,
--      OS, valor ou texto de negócio sai daqui. As tabelas de uso continuam sem acesso direto pelo cliente.
--
-- Sem cobrança real e sem gateway: o administrador registra o que foi combinado e pago fora do sistema.

create or replace function public.zt_platform_set_subscription_plan(
  p_company uuid,
  p_plan text,
  p_amount numeric,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_uid uuid:=auth.uid();
  v_plan text:=nullif(btrim(coalesce(p_plan,'')),'');
  v_reason text:=nullif(btrim(coalesce(p_reason,'')),'');
  v_before public.subscriptions%rowtype;
  v_after public.subscriptions%rowtype;
begin
  if v_uid is null then raise exception 'Não autenticado' using errcode='28000'; end if;
  if not public.zt_is_platform_admin() then
    raise exception 'Acesso administrativo necessário' using errcode='42501';
  end if;
  if p_company is null then raise exception 'Empresa obrigatória' using errcode='22023'; end if;
  if v_plan is null or char_length(v_plan)<2 or char_length(v_plan)>80 then
    raise exception 'Informe o nome do plano (2 a 80 caracteres)' using errcode='22023';
  end if;
  if p_amount is null or p_amount<0 or p_amount>100000 or p_amount<>round(p_amount,2) then
    raise exception 'Valor mensal inválido (0 a 100.000, com até 2 casas)' using errcode='22023';
  end if;
  if v_reason is null or char_length(v_reason)<3 or char_length(v_reason)>500 then
    raise exception 'Informe o motivo da alteração (3 a 500 caracteres)' using errcode='22023';
  end if;
  select s.* into v_before from public.subscriptions s where s.company_id=p_company for update;
  if not found then raise exception 'Assinatura não encontrada' using errcode='P0002'; end if;
  -- Repetir o mesmo pedido não gera nova auditoria.
  if v_before.plan is not distinct from v_plan and v_before.amount is not distinct from p_amount then
    return jsonb_build_object('company_id',p_company,'plan',v_before.plan,'amount',v_before.amount,'changed',false);
  end if;
  update public.subscriptions set plan=v_plan, amount=p_amount where company_id=p_company
  returning * into v_after;
  insert into public.platform_audit_logs(actor_id,company_id,action,before_data,after_data)
  values(v_uid,p_company,'subscription_plan_changed',
    jsonb_build_object('plan',v_before.plan,'amount',v_before.amount),
    jsonb_build_object('plan',v_after.plan,'amount',v_after.amount,'reason',v_reason));
  return jsonb_build_object('company_id',p_company,'plan',v_after.plan,'amount',v_after.amount,'changed',true);
end;
$$;
revoke all on function public.zt_platform_set_subscription_plan(uuid,text,numeric,text) from public, anon;
grant execute on function public.zt_platform_set_subscription_plan(uuid,text,numeric,text) to authenticated;
comment on function public.zt_platform_set_subscription_plan(uuid,text,numeric,text) is
  'Administrador da plataforma (MFA) define plano e valor mensal da assinatura, com motivo e auditoria. Sem cobrança real.';

create or replace function public.zt_platform_company_usage()
returns table(
  company_id uuid,
  pdfs_hoje integer,
  pdfs_30_dias integer,
  ia_30_dias integer,
  proprietarios integer,
  tecnicos integer,
  ultimo_acesso timestamptz
)
language plpgsql
stable
security definer
set search_path=''
as $$
begin
  if auth.uid() is null then raise exception 'Não autenticado' using errcode='28000'; end if;
  if not public.zt_is_platform_admin() then
    raise exception 'Acesso administrativo necessário' using errcode='42501';
  end if;
  return query
  select c.id,
    (select count(*)::integer from public.document_usage_events e
      where e.company_id=c.id and e.kind='quote_pdf' and e.created_at>now()-interval '24 hours'),
    (select count(*)::integer from public.document_usage_events e
      where e.company_id=c.id and e.kind='quote_pdf' and e.created_at>now()-interval '30 days'),
    (select count(*)::integer from public.ai_usage_events a
      where a.company_id=c.id and a.created_at>now()-interval '30 days'),
    (select count(*)::integer from public.company_members m
      where m.company_id=c.id and m.status='active' and m.role='owner'),
    (select count(*)::integer from public.company_members m
      where m.company_id=c.id and m.status='active' and m.role='technician'),
    (select max(p.last_seen_at) from public.company_members m join public.profiles p on p.id=m.user_id
      where m.company_id=c.id and m.status='active')
  from public.companies c;
end;
$$;
revoke all on function public.zt_platform_company_usage() from public, anon;
grant execute on function public.zt_platform_company_usage() to authenticated;
comment on function public.zt_platform_company_usage() is
  'Administrador da plataforma (MFA): uso agregado por empresa (PDFs, IA, membros, último acesso). Só contagens.';
