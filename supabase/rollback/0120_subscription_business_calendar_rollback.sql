-- Rollback da 0120: devolve as 8 funções ao texto exato do estado 0118 (dia UTC) e remove os helpers.
-- Não toca em dados. Só aplicar se a 0121 também tiver sido revertida antes (ela redefine zt_reactivate_subscription).
begin;

CREATE OR REPLACE FUNCTION zt_private.assert_operational_write_allowed(p_company uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_status public.zt_sub_status;
  v_end date;
begin
  if auth.uid() is null then
    raise exception 'Não autenticado' using errcode='28000';
  end if;

  select s.status, s.current_period_end
    into v_status, v_end
    from public.subscriptions s
   where s.company_id = p_company;

  if not found then
    raise exception 'Assinatura não encontrada' using errcode='42501';
  end if;

  if v_status not in ('trial','active')
     or (v_end is not null and v_end < current_date) then
    raise exception 'Assinatura inativa' using errcode='42501';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION zt_private.subscription_can_write(p_company uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (
    zt_private.is_member(p_company)
    or zt_private.is_platform_admin()
  ) and exists (
    select 1
      from public.subscriptions s
     where s.company_id = p_company
       and s.status in ('trial','active')
       and (s.current_period_end is null or s.current_period_end >= current_date)
  );
$function$;

CREATE OR REPLACE FUNCTION zt_private.zt_refresh_subscription_status(p_company uuid)
 RETURNS zt_sub_status
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_sub public.subscriptions; v_status public.zt_sub_status;
begin
  if auth.uid() is null then raise exception 'Não autenticado' using errcode='28000'; end if;
  if not (public.zt_is_member(p_company) or public.zt_is_platform_admin()) then raise exception 'Sem acesso à assinatura desta empresa' using errcode='42501'; end if;
  select * into v_sub from public.subscriptions where company_id=p_company for update;
  if v_sub.id is null then return null; end if;
  v_status := v_sub.status;
  if v_sub.current_period_end is not null and v_sub.current_period_end < current_date then
    if v_sub.status='trial' then v_status:='suspended';
    elsif v_sub.status='active' then v_status:='past_due';
    end if;
  end if;
  if v_status is distinct from v_sub.status then update public.subscriptions set status=v_status where id=v_sub.id; end if;
  return v_status;
end $function$;

CREATE OR REPLACE FUNCTION zt_private.zt_reactivate_subscription(p_company uuid)
 RETURNS zt_sub_status
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_sub public.subscriptions; v_new public.zt_sub_status;
begin
  if auth.uid() is null then raise exception 'Não autenticado' using errcode='28000'; end if;
  if not public.zt_is_owner(p_company) then raise exception 'Somente o proprietário pode reativar a assinatura' using errcode='42501'; end if;
  select * into v_sub from public.subscriptions where company_id=p_company for update;
  if v_sub.id is null then raise exception 'Assinatura não encontrada' using errcode='P0002'; end if;
  if v_sub.status <> 'canceled' then return v_sub.status; end if;
  if v_sub.current_period_end is null or v_sub.current_period_end < current_date then
    raise exception 'Seu período terminou. A reativação agora depende de uma nova cobrança.' using errcode='42501';
  end if;
  v_new := case when v_sub.provider_subscription_id is null then 'trial'::public.zt_sub_status else 'active'::public.zt_sub_status end;
  update public.subscriptions set status=v_new, canceled_at=null where id=v_sub.id;
  return v_new;
end $function$;

CREATE OR REPLACE FUNCTION zt_private.zt_consume_ai_quota(p_company uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid:=auth.uid(); v_status public.zt_sub_status; v_end date; v_count integer;
begin
  if v_uid is null then raise exception 'Não autenticado' using errcode='28000'; end if;
  if p_company is null then raise exception 'Empresa não informada' using errcode='22023'; end if;
  perform 1 from public.company_members where company_id=p_company and user_id=v_uid and status='active' for share;
  if not found then raise exception 'Sem acesso a esta empresa' using errcode='42501'; end if;
  select status,current_period_end into v_status,v_end from public.subscriptions where company_id=p_company;
  if v_status is null or v_status not in ('trial','active') or (v_end is not null and v_end<current_date) then
    raise exception 'Assinatura sem acesso à IA' using errcode='42501';
  end if;
  insert into zt_private.ai_quota_locks as l(company_id,user_id) values(p_company,v_uid)
    on conflict(company_id,user_id) do update set revision=l.revision+1;
  select count(*) into v_count from public.ai_usage_events
    where user_id=v_uid and company_id=p_company and created_at>now()-interval '1 minute';
  if v_count>=10 then raise exception 'Limite temporário de IA atingido. Tente novamente em instantes' using errcode='P0001'; end if;
  select count(*) into v_count from public.ai_usage_events
    where user_id=v_uid and company_id=p_company and created_at>now()-interval '24 hours';
  if v_count>=100 then raise exception 'Limite diário de IA atingido' using errcode='P0001'; end if;
  insert into public.ai_usage_events(user_id,company_id) values(v_uid,p_company);
  delete from public.ai_usage_events where created_at<now()-interval '30 days';
  return p_company;
end $function$;

CREATE OR REPLACE FUNCTION zt_private.zt_consume_quote_pdf_quota(p_company uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid:=auth.uid();
  v_minute int;
  v_day int;
  v_status public.zt_sub_status;
  v_end date;
begin
  if v_uid is null then raise exception 'Não autenticado' using errcode='28000'; end if;
  if p_company is null then raise exception 'Empresa não informada' using errcode='22023'; end if;
  if not public.zt_is_owner(p_company) then raise exception 'Somente o proprietário gera PDF de orçamento' using errcode='42501'; end if;

  select status,current_period_end into v_status,v_end from public.subscriptions where company_id=p_company;
  if v_status not in ('trial','active') or (v_end is not null and v_end < current_date) then
    raise exception 'Assinatura inativa' using errcode='42501';
  end if;

  select count(*) into v_minute
  from public.document_usage_events
  where user_id=v_uid and company_id=p_company and kind='quote_pdf'
    and created_at > now()-interval '1 minute';
  if v_minute >= 30 then raise exception 'Muitos PDFs em pouco tempo. Aguarde um minuto' using errcode='P0001'; end if;

  select count(*) into v_day
  from public.document_usage_events
  where user_id=v_uid and company_id=p_company and kind='quote_pdf'
    and created_at > now()-interval '24 hours';
  if v_day >= 300 then raise exception 'Limite diário de PDFs atingido' using errcode='P0001'; end if;

  insert into public.document_usage_events(user_id,company_id,kind) values(v_uid,p_company,'quote_pdf');
  delete from public.document_usage_events where created_at < now()-interval '30 days';
  return p_company;
end $function$;

CREATE OR REPLACE FUNCTION zt_private.zt_create_company(p_name text, p_activity text DEFAULT NULL::text, p_has_team boolean DEFAULT false, p_owner_name text DEFAULT NULL::text, p_phone text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_company uuid;
  v_existing uuid;
  v_invite uuid;
begin
  if v_uid is null then raise exception 'Não autenticado' using errcode = '28000'; end if;
  if p_name is null or length(trim(p_name)) = 0 then raise exception 'Informe o nome da empresa'; end if;

  select lower(btrim(u.email)) into v_email
    from auth.users u
   where u.id = v_uid and u.email_confirmed_at is not null;
  if v_email is null then
    raise exception 'Confirme seu e-mail antes de criar a empresa' using errcode = '42501', hint = 'email_not_confirmed';
  end if;

  insert into public.profiles(id, email)
  values (v_uid, (select u.email from auth.users u where u.id = v_uid))
  on conflict (id) do nothing;

  perform pg_advisory_xact_lock(hashtext(v_uid::text));

  -- Retry seguro: quem já é proprietário recebe a mesma empresa, sem novo convite nem novo trial.
  select m.company_id into v_existing
    from public.company_members m
    where m.user_id = v_uid and m.role = 'owner'
    order by m.created_at asc
    limit 1;

  if v_existing is not null then
    return v_existing;
  end if;

  select i.id into v_invite
    from public.beta_invites i
   where i.email = v_email and i.status = 'pending' and i.expires_at > now()
   order by i.created_at desc
   limit 1
   for update;

  if v_invite is null then
    raise exception 'O ZiisTec está em beta fechado. Este e-mail ainda não possui um convite.'
      using errcode = '42501', hint = 'beta_invite_required';
  end if;

  if exists (
    select 1 from public.profiles p
    where p.id = v_uid and p.onboarding_company_created_at is not null
  ) then
    raise exception 'O período de teste inicial desta conta já foi utilizado' using errcode = '42501';
  end if;

  insert into public.companies(name, activity, has_team, owner_name, phone)
  values (
    trim(p_name), nullif(trim(coalesce(p_activity,'')),''), coalesce(p_has_team,false),
    coalesce(nullif(trim(coalesce(p_owner_name,'')),''), (select p.full_name from public.profiles p where p.id = v_uid)),
    nullif(trim(coalesce(p_phone,'')),'')
  ) returning id into v_company;

  insert into public.company_members(company_id, user_id, role, status)
  values (v_company, v_uid, 'owner', 'active');

  -- Plano e valor vêm do default da tabela (Profissional, 79.90).
  insert into public.subscriptions(company_id, status, current_period_start, current_period_end)
  values (v_company, 'trial', current_date, current_date + 14)
  on conflict (company_id) do nothing;

  update public.beta_invites
     set status = 'used', used_at = now(), used_by = v_uid, company_id = v_company
   where id = v_invite;

  update public.profiles
     set onboarding_company_created_at = coalesce(onboarding_company_created_at, now())
   where id = v_uid;

  return v_company;
end;
$function$;

CREATE OR REPLACE FUNCTION public.zt_platform_renew_subscription(p_company uuid, p_period_end date, p_status zt_sub_status DEFAULT 'active'::zt_sub_status, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid:=auth.uid();
  v_today date:=current_date;
  v_reason text:=nullif(btrim(coalesce(p_reason,'')),'');
  v_before public.subscriptions%rowtype;
  v_after public.subscriptions%rowtype;
  v_start date;
begin
  if v_uid is null then raise exception 'Não autenticado' using errcode='28000'; end if;
  if not public.zt_is_platform_admin() then
    raise exception 'Acesso administrativo necessário' using errcode='42501';
  end if;
  if p_company is null then raise exception 'Empresa obrigatória' using errcode='22023'; end if;
  if p_status is null or p_status not in ('trial','active') then
    raise exception 'Renovação aceita somente trial ou active' using errcode='22023';
  end if;
  if p_period_end is null or p_period_end<v_today or p_period_end>v_today+400 then
    raise exception 'O novo fim do período deve estar entre hoje e 400 dias' using errcode='22023';
  end if;
  if v_reason is null or char_length(v_reason)<3 or char_length(v_reason)>500 then
    raise exception 'Informe o motivo da renovação (3 a 500 caracteres)' using errcode='22023';
  end if;

  select s.* into v_before from public.subscriptions s where s.company_id=p_company for update;
  if not found then raise exception 'Assinatura não encontrada' using errcode='P0002'; end if;

  -- Período vigente é estendido; vencido ou parado recomeça hoje.
  v_start:=case
    when v_before.status in ('trial','active') and v_before.current_period_start is not null
     and v_before.current_period_end is not null and v_before.current_period_end>=v_today
     and v_before.current_period_start<=p_period_end
      then v_before.current_period_start
    else v_today
  end;

  if v_before.status=p_status and v_before.current_period_start is not distinct from v_start
     and v_before.current_period_end is not distinct from p_period_end and v_before.canceled_at is null then
    return jsonb_build_object('company_id',p_company,'status',v_before.status,
      'current_period_start',v_before.current_period_start,'current_period_end',v_before.current_period_end,'changed',false);
  end if;

  update public.subscriptions
     set status=p_status, current_period_start=v_start, current_period_end=p_period_end, canceled_at=null
   where company_id=p_company
  returning * into v_after;

  insert into public.platform_audit_logs(actor_id,company_id,action,before_data,after_data)
  values(v_uid,p_company,'subscription_renewed',
    jsonb_build_object('status',v_before.status,'current_period_start',v_before.current_period_start,
      'current_period_end',v_before.current_period_end,'canceled_at',v_before.canceled_at),
    jsonb_build_object('status',v_after.status,'current_period_start',v_after.current_period_start,
      'current_period_end',v_after.current_period_end,'reason',v_reason));

  return jsonb_build_object('company_id',p_company,'status',v_after.status,
    'current_period_start',v_after.current_period_start,'current_period_end',v_after.current_period_end,'changed',true);
end;
$function$;

drop function if exists zt_private.zt_business_today();
drop function if exists zt_private.zt_business_date(timestamptz);
commit;
