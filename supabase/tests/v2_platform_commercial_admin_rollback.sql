-- ZiisTec — administração comercial da plataforma (0118): plano/valor e uso agregado por empresa.
-- Somente admin com MFA; validações; status e período intocados; auditoria única; retry sem efeito;
-- uso agregado correto e sem dado de negócio. Destino: SOMENTE CI descartável ou local. Termina em ROLLBACK.
begin;

create temp table zt_pc (
  admin_id uuid, owner_id uuid, outsider_id uuid, company_a uuid, company_b uuid, period_a text
) on commit drop;
create temp table zt_pc_calls (name text primary key, result jsonb) on commit drop;
create temp table zt_pc_results (name text primary key, ok boolean not null, detail text) on commit drop;
grant select, insert, update on zt_pc, zt_pc_calls, zt_pc_results to authenticated, anon;

create function pg_temp.record_result(p_name text, p_ok boolean, p_detail text default null)
returns void language sql as $$
  insert into zt_pc_results(name,ok,detail) values(p_name,coalesce(p_ok,false),left(p_detail,600));
$$;
create function pg_temp.as_user(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text,''), true);
  perform set_config('request.jwt.claims', json_build_object('sub',p_user,'role','authenticated','aal',p_aal)::text, true);
end $$;
create function pg_temp.plan_as(p_user uuid, p_aal text, p_company uuid, p_plan text, p_amount numeric, p_reason text)
returns jsonb language plpgsql as $$
begin
  perform pg_temp.as_user(p_user,p_aal);
  return public.zt_platform_set_subscription_plan(p_company,p_plan,p_amount,p_reason);
exception when others then
  return jsonb_build_object('error',sqlstate);
end $$;
create function pg_temp.usage_as(p_user uuid, p_aal text) returns jsonb language plpgsql as $$
begin
  perform pg_temp.as_user(p_user,p_aal);
  return coalesce((select jsonb_object_agg(u.company_id::text, to_jsonb(u) - 'company_id') from public.zt_platform_company_usage() u), '{}'::jsonb);
exception when others then
  return jsonb_build_object('error',sqlstate);
end $$;
create function pg_temp.sub(p_company uuid) returns jsonb language sql as $$
  select jsonb_build_object('status',s.status,'start',s.current_period_start,'end',s.current_period_end,
    'plan',s.plan,'amount',s.amount,'provider',s.provider,'canceled',s.canceled_at is not null)
    from public.subscriptions s where s.company_id=p_company;
$$;
create function pg_temp.plan_audits(p_company uuid) returns integer language sql as $$
  select count(*)::integer from public.platform_audit_logs a where a.company_id=p_company and a.action='subscription_plan_changed';
$$;

with candidates as (
  select u.id, row_number() over (order by u.id) as rn
  from auth.users u left join public.profiles p on p.id=u.id
  where not coalesce(p.is_platform_admin,false)
)
insert into zt_pc(admin_id,owner_id,outsider_id,company_a,company_b)
select (select id from candidates where rn=1),(select id from candidates where rn=2),(select id from candidates where rn=3),
       gen_random_uuid(),gen_random_uuid();

do $$
begin
  if exists(select 1 from zt_pc where admin_id is null or owner_id is null or outsider_id is null) then
    raise exception 'PLATFORM_COMMERCIAL_NEEDS_THREE_AUTH_USERS';
  end if;
  if not exists(select 1 from public.profiles p join zt_pc t on p.id=t.admin_id) then
    raise exception 'PLATFORM_COMMERCIAL_ADMIN_PROFILE_MISSING';
  end if;
end $$;

-- Administrador da plataforma só dentro desta transação.
update public.profiles set is_platform_admin=true where id=(select admin_id from zt_pc);

select set_config('request.jwt.claim.sub',(select owner_id::text from zt_pc),true);
insert into public.companies(id,name,has_team)
select company_a,'__PC_A__',true from zt_pc union all select company_b,'__PC_B__',false from zt_pc;
insert into public.subscriptions(company_id,status,current_period_start,current_period_end,plan,amount)
select company_a,'trial'::public.zt_sub_status,current_date-3,current_date+11,'ZiisTec Mensal',69.90 from zt_pc
union all select company_b,'active'::public.zt_sub_status,current_date-10,current_date+20,'ZiisTec Mensal',69.90 from zt_pc
on conflict (company_id) do update set status=excluded.status, current_period_start=excluded.current_period_start,
  current_period_end=excluded.current_period_end, plan=excluded.plan, amount=excluded.amount;
insert into public.company_members(company_id,user_id,role,status)
select company_a,owner_id,'owner'::public.zt_role,'active'::public.zt_member_status from zt_pc
union all select company_a,outsider_id,'technician'::public.zt_role,'active'::public.zt_member_status from zt_pc
union all select company_b,owner_id,'owner'::public.zt_role,'active'::public.zt_member_status from zt_pc;
-- Uso: 2 PDFs nas últimas 24 h e 1 de 40 dias atrás na A; 1 uso de IA na A; nada na B.
insert into public.document_usage_events(user_id,company_id,kind,created_at)
select owner_id,company_a,'quote_pdf',now()-interval '1 hour' from zt_pc
union all select owner_id,company_a,'quote_pdf',now()-interval '2 hours' from zt_pc
union all select owner_id,company_a,'quote_pdf',now()-interval '40 days' from zt_pc;
insert into public.ai_usage_events(user_id,company_id,created_at) select owner_id,company_a,now()-interval '3 days' from zt_pc;
update zt_pc set period_a=(select jsonb_build_object('status',s.status,'start',s.current_period_start,'end',s.current_period_end)::text
  from public.subscriptions s where s.company_id=zt_pc.company_a);

-- ------------------------------------------------------------------ chamadas recusadas
set local role authenticated;
do $$
declare t zt_pc%rowtype;
begin
  select * into t from zt_pc;
  insert into zt_pc_calls values('owner_plan',pg_temp.plan_as(t.owner_id,'aal2',t.company_a,'Plano X',10,'teste de permissão'));
  insert into zt_pc_calls values('outsider_plan',pg_temp.plan_as(t.outsider_id,'aal2',t.company_a,'Plano X',10,'teste de permissão'));
  insert into zt_pc_calls values('admin_aal1_plan',pg_temp.plan_as(t.admin_id,'aal1',t.company_a,'Plano X',10,'teste de permissão'));
  insert into zt_pc_calls values('owner_usage',pg_temp.usage_as(t.owner_id,'aal2'));
  insert into zt_pc_calls values('admin_aal1_usage',pg_temp.usage_as(t.admin_id,'aal1'));
  insert into zt_pc_calls values('empty_plan',pg_temp.plan_as(t.admin_id,'aal2',t.company_a,'  ',10,'motivo válido'));
  insert into zt_pc_calls values('long_plan',pg_temp.plan_as(t.admin_id,'aal2',t.company_a,repeat('x',81),10,'motivo válido'));
  insert into zt_pc_calls values('negative',pg_temp.plan_as(t.admin_id,'aal2',t.company_a,'Plano X',-1,'motivo válido'));
  insert into zt_pc_calls values('too_much',pg_temp.plan_as(t.admin_id,'aal2',t.company_a,'Plano X',100000.01,'motivo válido'));
  insert into zt_pc_calls values('three_decimals',pg_temp.plan_as(t.admin_id,'aal2',t.company_a,'Plano X',10.005,'motivo válido'));
  -- numeric do Postgres aceita NaN e Infinity: os dois têm de cair na validação.
  insert into zt_pc_calls values('nan',pg_temp.plan_as(t.admin_id,'aal2',t.company_a,'Plano X','NaN'::numeric,'motivo válido'));
  insert into zt_pc_calls values('infinity',pg_temp.plan_as(t.admin_id,'aal2',t.company_a,'Plano X','Infinity'::numeric,'motivo válido'));
  insert into zt_pc_calls values('null_amount',pg_temp.plan_as(t.admin_id,'aal2',t.company_a,'Plano X',null,'motivo válido'));
  insert into zt_pc_calls values('no_reason',pg_temp.plan_as(t.admin_id,'aal2',t.company_a,'Plano X',10,' '));
  insert into zt_pc_calls values('null_company',pg_temp.plan_as(t.admin_id,'aal2',null,'Plano X',10,'motivo válido'));
  insert into zt_pc_calls values('unknown',pg_temp.plan_as(t.admin_id,'aal2',gen_random_uuid(),'Plano X',10,'motivo válido'));
end $$;
reset role;
set local role anon;
do $$
declare t zt_pc%rowtype; v jsonb; w jsonb;
begin
  select * into t from zt_pc;
  begin v:=public.zt_platform_set_subscription_plan(t.company_a,'Plano X',10,'teste anon'); exception when others then v:=jsonb_build_object('error',sqlstate); end;
  begin perform public.zt_platform_company_usage(); w:='{"ok":true}'; exception when others then w:=jsonb_build_object('error',sqlstate); end;
  insert into zt_pc_calls values('anon_plan',v);
  insert into zt_pc_calls values('anon_usage',w);
end $$;
reset role;
do $$
declare t zt_pc%rowtype;
begin
  select * into t from zt_pc;
  perform pg_temp.record_result('00_acl',
    (select bool_and(p.prosecdef and p.proconfig @> array['search_path=""']::text[]
       and not has_function_privilege('anon',p.oid,'EXECUTE') and has_function_privilege('authenticated',p.oid,'EXECUTE')
       and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE'))
     from pg_proc p where p.oid in (to_regprocedure('public.zt_platform_set_subscription_plan(uuid,text,numeric,text)'),
                                    to_regprocedure('public.zt_platform_company_usage()'))),
    'acl');
  perform pg_temp.record_result('01_proprietario_tecnico_e_admin_sem_mfa_negados',
    (select bool_and(result->>'error' in ('42501','28000')) from zt_pc_calls
      where name in ('owner_plan','outsider_plan','admin_aal1_plan','owner_usage','admin_aal1_usage','anon_plan','anon_usage')),
    (select jsonb_object_agg(name,result)::text from zt_pc_calls
      where name in ('owner_plan','outsider_plan','admin_aal1_plan','owner_usage','admin_aal1_usage','anon_plan','anon_usage')));
  perform pg_temp.record_result('02_validacoes',
    (select bool_and(result->>'error'='22023') from zt_pc_calls
      where name in ('empty_plan','long_plan','negative','too_much','three_decimals','nan','infinity','null_amount','no_reason','null_company'))
    and (select result->>'error' from zt_pc_calls where name='unknown')='P0002',
    (select jsonb_object_agg(name,result)::text from zt_pc_calls
      where name in ('empty_plan','long_plan','negative','too_much','three_decimals','nan','infinity','null_amount','no_reason','null_company','unknown')));
  perform pg_temp.record_result('03_recusas_nao_alteram_nada',
    pg_temp.sub(t.company_a) @> jsonb_build_object('plan','ZiisTec Mensal','amount',69.90) and pg_temp.plan_audits(t.company_a)=0,
    pg_temp.sub(t.company_a)::text);
end $$;

-- ------------------------------------------------------------------ administrador com MFA
set local role authenticated;
do $$
declare t zt_pc%rowtype;
begin
  select * into t from zt_pc;
  insert into zt_pc_calls values('plan_a',pg_temp.plan_as(t.admin_id,'aal2',t.company_a,'  Fundador 10  ',49.90,'Primeiros 10 clientes: preço de fundador'));
  insert into zt_pc_calls values('plan_a_retry',pg_temp.plan_as(t.admin_id,'aal2',t.company_a,'Fundador 10',49.90,'repetição'));
  insert into zt_pc_calls values('usage_admin',pg_temp.usage_as(t.admin_id,'aal2'));
end $$;
reset role;
do $$
declare t zt_pc%rowtype; a public.platform_audit_logs%rowtype; u jsonb; cols text;
begin
  select * into t from zt_pc;
  select * into a from public.platform_audit_logs x where x.company_id=t.company_a and x.action='subscription_plan_changed';
  perform pg_temp.record_result('04_admin_define_plano_e_valor',
    (select result from zt_pc_calls where name='plan_a') @> jsonb_build_object('changed',true,'plan','Fundador 10','amount',49.90)
    and pg_temp.sub(t.company_a) @> jsonb_build_object('plan','Fundador 10','amount',49.90),
    pg_temp.sub(t.company_a)::text);
  perform pg_temp.record_result('05_status_periodo_e_provedor_intocados',
    (select jsonb_build_object('status',s.status,'start',s.current_period_start,'end',s.current_period_end)::text
       from public.subscriptions s where s.company_id=t.company_a)=t.period_a
    and pg_temp.sub(t.company_a) @> jsonb_build_object('provider',null,'canceled',false),
    pg_temp.sub(t.company_a)::text);
  perform pg_temp.record_result('06_auditoria_unica_e_retry_sem_efeito',
    (select result from zt_pc_calls where name='plan_a_retry') @> jsonb_build_object('changed',false)
    and pg_temp.plan_audits(t.company_a)=1 and a.actor_id=t.admin_id
    and a.before_data @> jsonb_build_object('plan','ZiisTec Mensal','amount',69.90)
    and a.after_data @> jsonb_build_object('plan','Fundador 10','amount',49.90,'reason','Primeiros 10 clientes: preço de fundador'),
    coalesce(to_jsonb(a)::text,'sem auditoria'));
  u:=(select result from zt_pc_calls where name='usage_admin');
  perform pg_temp.record_result('07_uso_agregado_correto',
    u->(t.company_a::text) @> jsonb_build_object('pdfs_hoje',2,'pdfs_30_dias',2,'ia_30_dias',1,'proprietarios',1,'tecnicos',1)
    and u->(t.company_b::text) @> jsonb_build_object('pdfs_hoje',0,'pdfs_30_dias',0,'ia_30_dias',0,'proprietarios',1,'tecnicos',0),
    coalesce((u->(t.company_a::text))::text,'')||' | '||coalesce((u->(t.company_b::text))::text,''));
  select string_agg(a2.attname, ',' order by a2.attnum) into cols
    from pg_proc p cross join lateral unnest(p.proargnames, p.proargmodes) with ordinality as a2(attname, mode, attnum)
   where p.oid=to_regprocedure('public.zt_platform_company_usage()') and a2.mode='t';
  perform pg_temp.record_result('08_uso_so_contagens_sem_dado_de_negocio',
    cols='company_id,pdfs_hoje,pdfs_30_dias,ia_30_dias,proprietarios,tecnicos,ultimo_acesso', cols);
end $$;
do $$
declare failures text;
begin
  select string_agg(name||': '||coalesce(detail,''),E'\n' order by name) into failures from zt_pc_results where not ok;
  if failures is not null then raise exception 'PLATFORM_COMMERCIAL_0118_FAILED: %',failures; end if;
  if (select count(*) from zt_pc_results)<>9 then raise exception 'PLATFORM_COMMERCIAL_0118_INCOMPLETE: % checks',(select count(*) from zt_pc_results); end if;
end $$;
select 'PLATFORM_COMMERCIAL_0118' as test,count(*) as checks,bool_and(ok) as all_ok from zt_pc_results;
rollback;
