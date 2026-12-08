-- ZiisTec — 0122: o técnico não lê plano nem valor da assinatura (B7); situação e período continuam disponíveis.
-- Sem a 0122 os itens 01, 02 e 07 falham (técnico lia a linha bruta). Cria os próprios usuários.
-- Destino: SOMENTE CI descartável ou local. Termina em ROLLBACK.
begin;

create temp table zt_mp_results (name text primary key, ok boolean not null, detail text) on commit drop;
grant select, insert on zt_mp_results to authenticated, anon;
create function pg_temp.rec(p_name text, p_ok boolean, p_detail text default null) returns void language sql as $$
  insert into zt_mp_results(name,ok,detail) values(p_name,coalesce(p_ok,false),left(p_detail,600));
$$;
create function pg_temp.as_user(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text,''), true);
  perform set_config('request.jwt.claims', json_build_object('sub',p_user,'role','authenticated','aal',p_aal)::text, true);
end $$;
create function pg_temp.val(p_sql text) returns text language plpgsql as $$
declare v text;
begin
  execute p_sql into v;
  return coalesce(v,'NULL');
exception when others then
  return 'ERR:'||sqlstate;
end $$;

-- a1 admin; o1 dono de c1; t1 técnico ativo de c1; t2 técnico desativado de c1; o2 dono de c2; o3 dono de c3 (sem assinatura).
insert into auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) values
  ('b3000000-0000-4000-8000-0000000000a1','authenticated','authenticated','mp.admin@exemplo.invalid',now(),'{}','{}',now(),now()),
  ('b3000000-0000-4000-8000-0000000000b1','authenticated','authenticated','mp.dono@exemplo.invalid',now(),'{}','{}',now(),now()),
  ('b3000000-0000-4000-8000-0000000000b2','authenticated','authenticated','mp.dono2@exemplo.invalid',now(),'{}','{}',now(),now()),
  ('b3000000-0000-4000-8000-0000000000b3','authenticated','authenticated','mp.dono3@exemplo.invalid',now(),'{}','{}',now(),now()),
  ('b3000000-0000-4000-8000-0000000000d1','authenticated','authenticated','mp.tecnico@exemplo.invalid',now(),'{}','{}',now(),now()),
  ('b3000000-0000-4000-8000-0000000000d2','authenticated','authenticated','mp.desligado@exemplo.invalid',now(),'{}','{}',now(),now());
insert into public.profiles(id,email,is_platform_admin) values
  ('b3000000-0000-4000-8000-0000000000a1','mp.admin@exemplo.invalid',true)
  on conflict (id) do update set is_platform_admin=true;
insert into public.profiles(id,email) values
  ('b3000000-0000-4000-8000-0000000000b1','mp.dono@exemplo.invalid'),
  ('b3000000-0000-4000-8000-0000000000b2','mp.dono2@exemplo.invalid'),
  ('b3000000-0000-4000-8000-0000000000b3','mp.dono3@exemplo.invalid'),
  ('b3000000-0000-4000-8000-0000000000d1','mp.tecnico@exemplo.invalid'),
  ('b3000000-0000-4000-8000-0000000000d2','mp.desligado@exemplo.invalid')
  on conflict (id) do nothing;
insert into public.companies(id,name) values
  ('b3000000-0000-4000-8000-0000000000c1','MP Empresa'),
  ('b3000000-0000-4000-8000-0000000000c2','MP Outra'),
  ('b3000000-0000-4000-8000-0000000000c3','MP Sem assinatura');
insert into public.company_members(company_id,user_id,role,status) values
  ('b3000000-0000-4000-8000-0000000000c1','b3000000-0000-4000-8000-0000000000b1','owner','active'),
  ('b3000000-0000-4000-8000-0000000000c1','b3000000-0000-4000-8000-0000000000d1','technician','active'),
  ('b3000000-0000-4000-8000-0000000000c1','b3000000-0000-4000-8000-0000000000d2','technician','disabled'),
  ('b3000000-0000-4000-8000-0000000000c2','b3000000-0000-4000-8000-0000000000b2','owner','active'),
  ('b3000000-0000-4000-8000-0000000000c3','b3000000-0000-4000-8000-0000000000b3','owner','active');
insert into public.subscriptions(company_id,status,plan,amount,current_period_start,current_period_end,provider,provider_customer_id,provider_subscription_id) values
  ('b3000000-0000-4000-8000-0000000000c1','active','Profissional',79.90,(now() at time zone 'America/Sao_Paulo')::date-5,(now() at time zone 'America/Sao_Paulo')::date+25,'manual','cus_mp','sub_mp'),
  ('b3000000-0000-4000-8000-0000000000c2','active','Profissional',79.90,(now() at time zone 'America/Sao_Paulo')::date-5,(now() at time zone 'America/Sao_Paulo')::date+25,null,null,null);

set local role authenticated;

-- 1) Técnico ativo: nada de linha bruta; projeção com situação e período, sem plano, valor ou provedor.
select pg_temp.as_user('b3000000-0000-4000-8000-0000000000d1','aal1');
select pg_temp.rec('01_tecnico_sem_linha_bruta',
  (select count(*) from public.subscriptions where company_id='b3000000-0000-4000-8000-0000000000c1')=0);
select pg_temp.rec('02_tecnico_recebe_situacao_e_periodo', pg_temp.val($q$
  select (j->>'status'='active' and j->>'current_period_end'=((now() at time zone 'America/Sao_Paulo')::date+25)::text
          and j ? 'current_period_start' and j ? 'canceled_at'
          and not (j ? 'plan') and not (j ? 'amount')
          and not (j ? 'provider') and not (j ? 'provider_customer_id') and not (j ? 'provider_subscription_id'))::text
    from (select public.zt_company_subscription('b3000000-0000-4000-8000-0000000000c1') j) x$q$)='true');
select pg_temp.rec('03_tecnico_continua_com_gate_e_refresh',
  public.zt_subscription_can_write('b3000000-0000-4000-8000-0000000000c1')
  and public.zt_refresh_subscription_status('b3000000-0000-4000-8000-0000000000c1')='active');
select pg_temp.rec('04_tecnico_nao_le_outra_empresa',
  pg_temp.val($q$select public.zt_company_subscription('b3000000-0000-4000-8000-0000000000c2')::text$q$)='ERR:42501');

-- 2) Proprietário: linha bruta e projeção completa (plano e valor), só da própria empresa.
select pg_temp.as_user('b3000000-0000-4000-8000-0000000000b1','aal1');
select pg_temp.rec('05_dono_le_linha_bruta',
  (select plan='Profissional' and amount=79.90 from public.subscriptions where company_id='b3000000-0000-4000-8000-0000000000c1'));
select pg_temp.rec('06_dono_recebe_plano_e_valor', pg_temp.val($q$
  select (j->>'plan'='Profissional' and (j->>'amount')::numeric=79.90 and not (j ? 'provider_subscription_id'))::text
    from (select public.zt_company_subscription('b3000000-0000-4000-8000-0000000000c1') j) x$q$)='true');
select pg_temp.as_user('b3000000-0000-4000-8000-0000000000b2','aal1');
select pg_temp.rec('07_dono_nao_le_outra_empresa',
  (select count(*) from public.subscriptions where company_id='b3000000-0000-4000-8000-0000000000c1')=0
  and pg_temp.val($q$select public.zt_company_subscription('b3000000-0000-4000-8000-0000000000c1')::text$q$)='ERR:42501');
select pg_temp.as_user('b3000000-0000-4000-8000-0000000000b3','aal1');
select pg_temp.rec('08_empresa_sem_assinatura_devolve_nulo',
  pg_temp.val($q$select public.zt_company_subscription('b3000000-0000-4000-8000-0000000000c3')::text$q$)='NULL');

-- 3) Colaborador desativado perde tudo na hora.
select pg_temp.as_user('b3000000-0000-4000-8000-0000000000d2','aal1');
select pg_temp.rec('09_desativado_sem_acesso',
  (select count(*) from public.subscriptions where company_id='b3000000-0000-4000-8000-0000000000c1')=0
  and pg_temp.val($q$select public.zt_company_subscription('b3000000-0000-4000-8000-0000000000c1')::text$q$)='ERR:42501');

-- 4) Admin: com MFA lê tudo (painel); sem MFA não é membro nem admin.
select pg_temp.as_user('b3000000-0000-4000-8000-0000000000a1','aal2');
select pg_temp.rec('10_admin_mfa_le_tudo',
  (select count(*) from public.subscriptions where company_id in ('b3000000-0000-4000-8000-0000000000c1','b3000000-0000-4000-8000-0000000000c2'))=2
  and pg_temp.val($q$select public.zt_company_subscription('b3000000-0000-4000-8000-0000000000c1')->>'amount'$q$)='79.90');
select pg_temp.as_user('b3000000-0000-4000-8000-0000000000a1','aal1');
select pg_temp.rec('11_admin_sem_mfa_negado',
  (select count(*) from public.subscriptions where company_id='b3000000-0000-4000-8000-0000000000c1')=0
  and pg_temp.val($q$select public.zt_company_subscription('b3000000-0000-4000-8000-0000000000c1')::text$q$)='ERR:42501');
reset role;

-- 5) Anon e superfície.
set local role anon;
select pg_temp.rec('12_anon_sem_acesso',
  pg_temp.val($q$select public.zt_company_subscription('b3000000-0000-4000-8000-0000000000c1')::text$q$) like 'ERR:%'
  and pg_temp.val($q$select count(*)::text from public.subscriptions$q$) in ('0','ERR:42501'));
reset role;
select pg_temp.rec('13_privilegios', pg_temp.val($q$select
  (has_function_privilege('authenticated','public.zt_company_subscription(uuid)','execute')
   and not has_function_privilege('anon','public.zt_company_subscription(uuid)','execute')
   and (select prosecdef and proconfig::text like '%search_path=%' from pg_proc where oid='public.zt_company_subscription(uuid)'::regprocedure)
   and (select pg_get_expr(polqual,polrelid) from pg_policy where polrelid='public.subscriptions'::regclass and polname='p_subs_select')
       ='(zt_is_owner(company_id) OR zt_is_platform_admin())')::text$q$)='true');

do $$
declare failures text;
begin
  select string_agg(name||': '||coalesce(detail,''),E'\n' order by name) into failures from zt_mp_results where not ok;
  if failures is not null then raise exception 'SUBSCRIPTION_MEMBER_PROJECTION_0122_FAILED: %',failures; end if;
  if (select count(*) from zt_mp_results)<>13 then raise exception 'SUBSCRIPTION_MEMBER_PROJECTION_0122_INCOMPLETE: % checks',(select count(*) from zt_mp_results); end if;
end $$;
select 'SUBSCRIPTION_MEMBER_PROJECTION_0122' as test,count(*) as checks,bool_and(ok) as all_ok from zt_mp_results;
rollback;
