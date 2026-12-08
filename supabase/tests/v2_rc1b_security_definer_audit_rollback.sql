-- ZiisTec RC-1B — SECURITY DEFINER inventory invariants + role/tenant/subscription matrix.
begin;

show session_replication_role;
do $$ begin
  if current_setting('session_replication_role') <> 'origin' then
    raise exception 'RC1B_SECURITY_ASSERTIONS_REQUIRE_ORIGIN';
  end if;
end $$;

-- Inventory invariants for application-owned schemas.
do $$
declare v_total int; v_anon int; v_missing_path int; v_private_auth int; v_dynamic int;
begin
  select count(*) into v_total from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.prosecdef and n.nspname in ('public','zt_private');
  -- 0092 adds nine definers; replacing the existing quota definer adds zero.
  -- 0094 adds two public definers (plan context and plan revision); its catalog helpers are invoker.
  -- 0095 adds one public definer (active reference revalidation); its quote/agenda helpers are invoker.
  -- 0096 adds one public definer (owner read-only queries); its read helpers are invoker.
  -- 0097 adds no definer (owner writes reuse plan/execute); its write helpers are invoker.
  -- 0098 adds one public definer (platform-admin subscription renewal, MFA-gated and audited).
  -- 0099 adds four public definers (own beta-invite status; MFA-gated list/create/revoke); zt_create_company is replaced.
  -- 0100 adds one public definer (owner-only service receipt issue/reissue).
  -- 0101–0104 add three public definers (idempotent technical report; owner-only client history; OS detail for owner/assigned);
  -- their triggers are invoker and zt_save_work_order is replaced.
  -- 0105 adds two public definers (service report projection by role; field items without price for the technician).
  -- 0108 adds none (composite supplier foreign keys). 0109 adds one public definer (idempotent stock adjustment overload; the old one keeps existing, without browser EXECUTE).
  -- 0110 adds one public definer (invite e-mail throttle claim).
  -- 0111 adds seven public definers (technical base save; attendance confirmation save; report facts; AI report claim/complete/mark-used/usage).
  -- 0113–0115 (Central Técnica) add fifteen public definers, all with search_path='' and no anon EXECUTE:
  --   0113: zt_eq_can_read, zt_eq_can_write, zt_guard_subscription_write_if_tenant,
  --         zt_eq_guard_model, zt_eq_guard_model_scope, zt_eq_guard_area, zt_eq_guide_guard;
  --   0114: zt_equipment_search;
  --   0115: zt_eq_guard_installed_equipment_model, zt_set_installed_equipment_model,
  --         zt_eq_guard_work_order_equipment, zt_equipment_cases, zt_equipment_cases_count,
  --         zt_publish_work_order_technical_case, zt_unpublish_work_order_technical_case
  --         (owner-only curated case publication; the security fix before the first H0 apply).
  --   Their zt_private helpers (zt_ct_terms, zt_eq_validate_guide_sections, zt_eq_guide_search_text,
  --   zt_ct_case_payload) are invoker, and so are the two new trigger guards of 0113
  --   (zt_eq_guard_company_immutable, zt_eq_guard_document_official): they add no definer.
  -- 0116 (Operations Dispatch) adds seven definers, all with search_path='' and no anon EXECUTE:
  --   public: zt_assign_work_order, zt_schedule_work_order, zt_set_work_order_priority,
  --           zt_operations_board, zt_work_order_schedule_conflicts;
  --   zt_private: dispatch_load_work_order, dispatch_replay (both without browser EXECUTE).
  --   zt_private.wo_schedule_conflicts is invoker, and so stays
  --   zt_guard_work_order_technician_update, which 0116 only redefines to cover priority.
  -- 0117 (Registrar serviço realizado) adds one public definer, with search_path='' and
  --   no anon EXECUTE: zt_register_completed_work_order (owner-only, idempotent,
  --   transactional registration of a service already performed). It reuses the official
  --   save/complete/stock paths and redefines no existing function.
  -- 0118 (administração comercial da plataforma) adds two public definers, both with search_path='',
  --   no anon EXECUTE and platform-admin + MFA (aal2) checked inside: zt_platform_set_subscription_plan
  --   (plan/amount with reason and audit) and zt_platform_company_usage (aggregated counts only).
  -- 0119 is reserved for Cliente Zero (Ziis Manager) and is not in this branch.
  -- 0120 (calendário comercial) adds no definer: zt_business_date/zt_business_today are invoker helpers in zt_private
  --   without browser EXECUTE; the eight subscription rules it touches are replaced, not added.
  -- 0121 (controles administrativos) adds one public definer, with search_path='', no anon EXECUTE and
  --   platform-admin + MFA checked inside: zt_platform_cancel_subscription (reason + audit). The owner cancel/reactivate
  --   definers in zt_private are replaced.
  -- 0122 (projeção da assinatura) adds one public definer, with search_path='' and no anon EXECUTE:
  --   zt_company_subscription (status/period to active members; plan/amount only to owner/admin).
  -- Cadeia: 149 (0112) -> 164 (0113-0115 corrigidas) -> 171 (0116) -> 172 (0117) -> 174 (0118) -> 175 (0121) -> 176 (0122).
  if v_total<>176 then raise exception 'RC1B_DEFINER_INVENTORY_DRIFT expected=176 actual=%',v_total; end if;
  if (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='public' and p.proname in ('zt_platform_set_subscription_plan','zt_platform_company_usage')
         and p.prosecdef and p.proconfig @> array['search_path=""'] and not has_function_privilege('anon',p.oid,'EXECUTE'))<>2 then
    raise exception 'RC1B_COMMERCIAL_ADMIN_DEFINERS_MISSING';
  end if;
  if (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='public' and p.proname in ('zt_platform_cancel_subscription','zt_company_subscription')
         and p.prosecdef and p.proconfig @> array['search_path=""'] and not has_function_privilege('anon',p.oid,'EXECUTE'))<>2 then
    raise exception 'RC1B_SUBSCRIPTION_V11_DEFINERS_MISSING';
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
              where n.nspname='zt_private' and p.proname in ('zt_business_date','zt_business_today') and p.prosecdef) then
    raise exception 'RC1B_BUSINESS_CALENDAR_HELPER_IS_DEFINER';
  end if;
  if not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
                 where n.nspname='public' and p.proname='zt_register_completed_work_order'
                   and p.prosecdef and p.proconfig @> array['search_path=""']) then
    raise exception 'RC1B_RETROACTIVE_DEFINER_MISSING';
  end if;

  select count(*) into v_anon from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.prosecdef and n.nspname in ('public','zt_private') and has_function_privilege('anon',p.oid,'EXECUTE');
  if v_anon<>0 then raise exception 'RC1B_ANON_DEFINER_EXECUTE=%',v_anon; end if;

  select count(*) into v_missing_path from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.prosecdef and n.nspname in ('public','zt_private') and not exists (select 1 from unnest(coalesce(p.proconfig,array[]::text[])) c where c like 'search_path=%');
  if v_missing_path<>0 then raise exception 'RC1B_DEFINER_WITHOUT_EXPLICIT_SEARCH_PATH=%',v_missing_path; end if;

  select count(*) into v_private_auth from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.prosecdef and n.nspname='zt_private' and has_function_privilege('authenticated',p.oid,'EXECUTE');
  if v_private_auth<>0 then raise exception 'RC1B_PRIVATE_DEFINER_EXPOSED_TO_AUTH=%',v_private_auth; end if;

  if has_schema_privilege('anon','public','CREATE') or has_schema_privilege('authenticated','public','CREATE') or has_schema_privilege('service_role','public','CREATE') then
    raise exception 'RC1B_PUBLIC_SCHEMA_CREATE_EXPOSED';
  end if;
  if has_schema_privilege('anon','zt_private','USAGE') or has_schema_privilege('authenticated','zt_private','USAGE') then
    raise exception 'RC1B_PRIVATE_SCHEMA_USAGE_EXPOSED';
  end if;

  select count(*) into v_dynamic from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.prosecdef and n.nspname in ('public','zt_private') and lower(p.prosrc) ~ '\mexecute\M';
  if v_dynamic<>1 then raise exception 'RC1B_UNEXPECTED_DYNAMIC_SQL_COUNT=%',v_dynamic; end if;
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.prosecdef and n.nspname='public' and p.proname='rls_auto_enable' and p.proconfig @> array['search_path=pg_catalog']::text[] and not has_function_privilege('authenticated',p.oid,'EXECUTE') and not has_function_privilege('anon',p.oid,'EXECUTE')) then
    raise exception 'RC1B_RLS_AUTO_ENABLE_NOT_HARDENED';
  end if;
end $$;

-- Verify the actual Assistant catalog/ACL, not only the aggregate inventory.
-- Six new private + three new public definers; quota is replaced, not added.
do $$
declare r record; v_oid oid; v_proc pg_proc%rowtype;
begin
  for r in select * from (values
    ('zt_private.assistant_purge_plans()',true,false),
    ('zt_private.assistant_audit(uuid,uuid,text,text,text,bytea)',true,false),
    ('zt_private.assistant_authorize(uuid,text)',true,false),
    ('zt_private.assistant_subscription(uuid)',true,false),
    ('zt_private.assistant_resolve(uuid,text,text,boolean)',true,false),
    ('zt_private.assistant_target(uuid,text,uuid,boolean)',true,false),
    ('public.zt_assistant_plan(uuid,text,jsonb,uuid)',true,true),
    ('public.zt_assistant_execute(uuid,uuid,text)',true,true),
    ('public.zt_assistant_consume_ai_quota(uuid)',true,true),
    ('zt_private.zt_consume_ai_quota(uuid)',true,false),
    ('zt_private.assistant_validate(text,jsonb)',false,false),
    ('zt_private.assistant_error_code(text)',false,false),
    ('public.zt_assistant_plan_context(uuid,uuid)',true,true),
    ('public.zt_assistant_revise(uuid,uuid,text,jsonb,uuid)',true,true),
    ('zt_private.assistant_match(uuid,text,text,uuid)',false,false),
    ('zt_private.assistant_validate_quote(jsonb)',false,false),
    ('zt_private.assistant_quote_resolve(uuid,jsonb)',false,false),
    ('zt_private.assistant_quote_items(uuid,jsonb)',false,false),
    ('public.zt_assistant_reference(uuid,text,uuid)',true,true),
    ('zt_private.assistant_doc_find(uuid,text,text)',false,false),
    ('zt_private.assistant_validate_quote_change(text,jsonb)',false,false),
    ('zt_private.assistant_quote_version(uuid,uuid)',false,false),
    ('zt_private.assistant_quote_block(uuid,uuid,text)',false,false),
    ('zt_private.assistant_quote_change(uuid,text,jsonb)',false,false),
    ('zt_private.assistant_quote_apply(uuid,text,uuid,uuid,jsonb)',false,false),
    ('zt_private.assistant_wo_change(uuid,text,jsonb)',false,false),
    ('public.zt_assistant_read(uuid,text,jsonb,uuid)',true,true),
    ('zt_private.assistant_read_client(uuid,jsonb)',false,false),
    ('zt_private.assistant_read_product(uuid,text)',false,false),
    ('zt_private.assistant_wo_matches(uuid,uuid,text)',false,false),
    ('zt_private.assistant_wo_card(uuid,uuid,boolean)',false,false),
    ('zt_private.assistant_agenda_card(uuid,uuid)',false,false),
    ('zt_private.assistant_read_validate(text,jsonb)',false,false),
    ('zt_private.assistant_read_run(uuid,text,jsonb)',false,false),
    ('zt_private.assistant_validate_owner_write(text,jsonb)',false,false),
    ('zt_private.assistant_owner_write_plan(uuid,text,jsonb)',false,false),
    ('zt_private.assistant_owner_write_apply(uuid,text,jsonb)',false,false)
  ) as expected(signature,is_definer,authenticated_execute) loop
    v_oid:=to_regprocedure(r.signature);
    if v_oid is null then raise exception 'ASSISTANT_FUNCTION_MISSING: %',r.signature; end if;
    select * into strict v_proc from pg_proc where oid=v_oid;
    if v_proc.prosecdef is distinct from r.is_definer then
      raise exception 'ASSISTANT_SECURITY_MODE_DRIFT: %',r.signature;
    end if;
    if not exists(select 1 from unnest(coalesce(v_proc.proconfig,array[]::text[])) setting
      where setting in ('search_path=','search_path=""')) then
      raise exception 'ASSISTANT_SEARCH_PATH_NOT_EMPTY: %',r.signature;
    end if;
    if exists(select 1 from aclexplode(coalesce(v_proc.proacl,acldefault('f',v_proc.proowner))) acl
      where acl.grantee=0 and acl.privilege_type='EXECUTE') then
      raise exception 'ASSISTANT_PUBLIC_EXECUTE: %',r.signature;
    end if;
    if has_function_privilege('anon',v_oid,'EXECUTE') then
      raise exception 'ASSISTANT_ANON_EXECUTE: %',r.signature;
    end if;
    if has_function_privilege('authenticated',v_oid,'EXECUTE') is distinct from r.authenticated_execute then
      raise exception 'ASSISTANT_AUTH_EXECUTE_DRIFT: %',r.signature;
    end if;
  end loop;
  if has_function_privilege('service_role','zt_private.assistant_purge_plans()','EXECUTE') then
    raise exception 'ASSISTANT_CLEANUP_SERVICE_ROLE_EXPOSED';
  end if;
  if to_regprocedure('public.zt_assistant_execute(uuid,uuid)') is not null then
    raise exception 'ASSISTANT_LEGACY_EXECUTE_SIGNATURE_PRESENT';
  end if;
end $$;

-- Fixture bootstrap is deliberately outside the authorization behavior being tested.
set local session_replication_role = replica;
insert into public.company_members(company_id,user_id,role,status,job_title)
values ('20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000004','technician','active','RC1B Tech B')
on conflict (company_id,user_id) do update set role='technician',status='active';

insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('00000000-0000-0000-0000-000000000000','10000000-0000-0000-0000-000000000005','authenticated','authenticated','rc1b-no-membership@example.invalid','',now(),'{}','{}',now(),now());
insert into public.profiles(id,full_name,email) values ('10000000-0000-0000-0000-000000000005','RC1B No Membership','rc1b-no-membership@example.invalid');
set local session_replication_role = origin;
show session_replication_role;
do $$ begin
  if current_setting('session_replication_role') <> 'origin' then
    raise exception 'RC1B_ROLE_MATRIX_REQUIRES_ORIGIN';
  end if;
end $$;

create temp table rc1b_sd_result(k text primary key, ok boolean) on commit drop;
grant select,insert on rc1b_sd_result to authenticated,anon;

-- Owner A positive.
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true); set local role authenticated;
do $$ begin
  perform public.zt_save_post_sale_policy('20000000-0000-0000-0000-000000000001',null,'RC1B Owner A','check_in',7,true);
  insert into rc1b_sd_result values ('owner_a_positive',true);
end $$; reset role;

-- Tech A cannot execute owner-only write.
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000003',true); set local role authenticated;
do $$ declare b boolean:=false; begin
  begin perform public.zt_save_post_sale_policy('20000000-0000-0000-0000-000000000001',null,'RC1B Tech A','check_in',7,true); exception when others then b:=true; end;
  insert into rc1b_sd_result values ('tech_a_owner_only_block',b);
end $$; reset role;

-- Owner B cannot cross tenant into A.
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',true); set local role authenticated;
do $$ declare b boolean:=false; begin
  begin perform public.zt_save_post_sale_policy('20000000-0000-0000-0000-000000000001',null,'RC1B Owner B Cross','check_in',7,true); exception when others then b:=true; end;
  insert into rc1b_sd_result values ('owner_b_cross_tenant_block',b);
end $$; reset role;

-- Tech B cannot execute owner-only write even in own tenant.
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000004',true); set local role authenticated;
do $$ declare b boolean:=false; begin
  begin perform public.zt_save_post_sale_policy('20000000-0000-0000-0000-000000000002',null,'RC1B Tech B','check_in',7,true); exception when others then b:=true; end;
  insert into rc1b_sd_result values ('tech_b_owner_only_block',b);
end $$; reset role;

-- No-membership user blocked.
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000005',true); set local role authenticated;
do $$ declare b boolean:=false; begin
  begin perform public.zt_save_post_sale_policy('20000000-0000-0000-0000-000000000001',null,'RC1B None','check_in',7,true); exception when others then b:=true; end;
  insert into rc1b_sd_result values ('no_membership_block',b);
end $$; reset role;

-- Disabled membership loses privileged access.
update public.company_members set status='disabled' where company_id='20000000-0000-0000-0000-000000000001' and user_id='10000000-0000-0000-0000-000000000003';
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000003',true); set local role authenticated;
do $$ declare b boolean:=false; begin
  begin perform public.zt_save_post_sale_policy('20000000-0000-0000-0000-000000000001',null,'RC1B Disabled','check_in',7,true); exception when others then b:=true; end;
  insert into rc1b_sd_result values ('disabled_membership_block',b);
end $$; reset role;

-- Inactive subscription blocks owner write.
update public.subscriptions set status='canceled' where company_id='20000000-0000-0000-0000-000000000001';
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true); set local role authenticated;
do $$ declare b boolean:=false; begin
  begin perform public.zt_save_post_sale_policy('20000000-0000-0000-0000-000000000001',null,'RC1B Canceled','check_in',7,true); exception when others then b:=true; end;
  insert into rc1b_sd_result values ('inactive_subscription_block',b);
end $$; reset role;

-- anon has no EXECUTE on the privileged RPC.
set local role anon;
do $$ declare b boolean:=false; begin
  begin perform public.zt_save_post_sale_policy('20000000-0000-0000-0000-000000000001',null,'RC1B Anon','check_in',7,true); exception when insufficient_privilege then b:=true; when others then b:=true; end;
  insert into rc1b_sd_result values ('anon_execute_block',b);
end $$; reset role;

do $$ declare failed text; begin
  select string_agg(k,', ') into failed from rc1b_sd_result where not ok;
  if failed is not null then raise exception 'RC1B_SECURITY_DEFINER_TEST_FAILED: %',failed; end if;
  if (select count(*) from rc1b_sd_result)<>8 then raise exception 'RC1B_SECURITY_DEFINER_TEST_INCOMPLETE'; end if;
end $$;
select 'RC1B_SECURITY_DEFINER_AUDIT_OK' as test, count(*) as assertions from rc1b_sd_result where ok;
rollback;
