-- ZiisTec — 0120: calendário comercial America/Sao_Paulo nas regras de assinatura (B1).
-- Instantes fixos cobrem 20:59, 21:00, 23:59:59 e 00:00 de Brasília; o restante usa o relógio real, em qualquer
-- horário: o último dia de validade (dia comercial de hoje) libera escrita, cotas, renovação e reativação.
-- Cria os próprios usuários. Destino: SOMENTE CI descartável ou local. Termina em ROLLBACK.
begin;

create temp table zt_bc_results (name text primary key, ok boolean not null, detail text) on commit drop;
grant select, insert on zt_bc_results to authenticated;
create function pg_temp.rec(p_name text, p_ok boolean, p_detail text default null) returns void language sql as $$
  insert into zt_bc_results(name,ok,detail) values(p_name,coalesce(p_ok,false),left(p_detail,600));
$$;
create function pg_temp.as_user(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub',p_user,'role','authenticated','aal',p_aal)::text, true);
end $$;
create function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end $$;

-- Usuários e empresas próprios do teste.
insert into auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) values
  ('b1000000-0000-4000-8000-0000000000a1','authenticated','authenticated','bc.admin@exemplo.invalid',now(),'{}','{}',now(),now()),
  ('b1000000-0000-4000-8000-0000000000b1','authenticated','authenticated','bc.dono@exemplo.invalid',now(),'{}','{}',now(),now()),
  ('b1000000-0000-4000-8000-0000000000b2','authenticated','authenticated','bc.dono2@exemplo.invalid',now(),'{}','{}',now(),now()),
  ('b1000000-0000-4000-8000-0000000000b3','authenticated','authenticated','bc.novo@exemplo.invalid',now(),'{}','{}',now(),now());
insert into public.profiles(id,email,is_platform_admin) values
  ('b1000000-0000-4000-8000-0000000000a1','bc.admin@exemplo.invalid',true)
  on conflict (id) do update set is_platform_admin=true;
insert into public.profiles(id,email) values
  ('b1000000-0000-4000-8000-0000000000b1','bc.dono@exemplo.invalid'),
  ('b1000000-0000-4000-8000-0000000000b2','bc.dono2@exemplo.invalid'),
  ('b1000000-0000-4000-8000-0000000000b3','bc.novo@exemplo.invalid')
  on conflict (id) do nothing;
insert into public.companies(id,name) values
  ('b1000000-0000-4000-8000-0000000000c1','BC Último Dia'),
  ('b1000000-0000-4000-8000-0000000000c2','BC Vencida Ontem'),
  ('b1000000-0000-4000-8000-0000000000c3','BC Trial Vencido');
insert into public.company_members(company_id,user_id,role,status) values
  ('b1000000-0000-4000-8000-0000000000c1','b1000000-0000-4000-8000-0000000000b1','owner','active'),
  ('b1000000-0000-4000-8000-0000000000c2','b1000000-0000-4000-8000-0000000000b2','owner','active'),
  ('b1000000-0000-4000-8000-0000000000c3','b1000000-0000-4000-8000-0000000000b2','owner','active');
insert into public.subscriptions(company_id,status,current_period_start,current_period_end) values
  ('b1000000-0000-4000-8000-0000000000c1','active',zt_private.zt_business_today()-30,zt_private.zt_business_today()),
  ('b1000000-0000-4000-8000-0000000000c2','active',zt_private.zt_business_today()-31,zt_private.zt_business_today()-1),
  ('b1000000-0000-4000-8000-0000000000c3','trial',zt_private.zt_business_today()-15,zt_private.zt_business_today()-1);
insert into public.beta_invites(email,status,expires_at) values ('bc.novo@exemplo.invalid','pending',now()+interval '7 days');

-- 1) Instantes fixos: o dia comercial só vira à meia-noite de Brasília.
select pg_temp.rec('01_2059_brt', zt_private.zt_business_date('2026-12-07 20:59:59-03')='2026-12-07');
select pg_temp.rec('02_2100_brt_ja_e_outro_dia_em_utc',
  zt_private.zt_business_date('2026-12-07 21:00:00-03')='2026-12-07'
  and ('2026-12-07 21:00:00-03'::timestamptz at time zone 'UTC')::date='2026-12-08');
select pg_temp.rec('03_2359_brt', zt_private.zt_business_date('2026-12-07 23:59:59-03')='2026-12-07');
select pg_temp.rec('04_meia_noite_brt', zt_private.zt_business_date('2026-12-08 00:00:00-03')='2026-12-08');
select pg_temp.rec('05_hoje_comercial_e_o_de_brasilia',
  zt_private.zt_business_today()=(now() at time zone 'America/Sao_Paulo')::date,
  'utc='||current_date||' brt='||zt_private.zt_business_today());

-- 2) Estrutura: nenhuma regra de assinatura usa o dia UTC; helpers fora do alcance do cliente.
select pg_temp.rec('06_sem_current_date_nas_regras', not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where ((n.nspname='zt_private' and p.proname in ('assert_operational_write_allowed','subscription_can_write',
            'zt_refresh_subscription_status','zt_reactivate_subscription','zt_consume_ai_quota',
            'zt_consume_quote_pdf_quota','zt_create_company'))
       or (n.nspname='public' and p.proname='zt_platform_renew_subscription'))
     and p.prosrc ~* '\mcurrent_date\M'));
select pg_temp.rec('07_helpers_sem_execute_para_cliente',
  not has_function_privilege('authenticated','zt_private.zt_business_today()','execute')
  and not has_function_privilege('anon','zt_private.zt_business_today()','execute')
  and not has_function_privilege('authenticated','zt_private.zt_business_date(timestamptz)','execute'));

create temp table zt_bc_ctx on commit drop as select zt_private.zt_business_today() as hoje;
grant select on zt_bc_ctx to authenticated;
create temp table zt_bc_ctx_nova (id uuid) on commit drop;
grant select, insert on zt_bc_ctx_nova to authenticated;

-- 3) Relógio real como proprietário: último dia libera; vencida ontem bloqueia.
set local role authenticated;
select pg_temp.as_user('b1000000-0000-4000-8000-0000000000b1','aal1');
select pg_temp.rec('08_ultimo_dia_libera_escrita',
  public.zt_subscription_can_write('b1000000-0000-4000-8000-0000000000c1')
  and pg_temp.err($q$insert into public.clients(company_id,name) values('b1000000-0000-4000-8000-0000000000c1','Cliente no último dia')$q$)='ok');
select pg_temp.rec('09_ultimo_dia_refresh_mantem_ativa',
  public.zt_refresh_subscription_status('b1000000-0000-4000-8000-0000000000c1')='active');
select pg_temp.rec('10_ultimo_dia_cota_pdf_liberada',
  pg_temp.err($q$select public.zt_consume_quote_pdf_quota('b1000000-0000-4000-8000-0000000000c1')$q$)='ok');
select pg_temp.rec('11_ultimo_dia_cota_ia_liberada',
  pg_temp.err($q$select public.zt_consume_ai_quota('b1000000-0000-4000-8000-0000000000c1')$q$)='ok');
select pg_temp.rec('12_reativa_proprio_cancelamento_no_ultimo_dia',
  public.zt_cancel_subscription('b1000000-0000-4000-8000-0000000000c1')='canceled'
  and public.zt_reactivate_subscription('b1000000-0000-4000-8000-0000000000c1') in ('trial','active'));

select pg_temp.as_user('b1000000-0000-4000-8000-0000000000b2','aal1');
select pg_temp.rec('13_vencida_ontem_bloqueia_escrita',
  not public.zt_subscription_can_write('b1000000-0000-4000-8000-0000000000c2')
  and pg_temp.err($q$insert into public.clients(company_id,name) values('b1000000-0000-4000-8000-0000000000c2','Bloqueado')$q$)='42501');
select pg_temp.rec('14_vencida_ontem_vira_pendente',
  public.zt_refresh_subscription_status('b1000000-0000-4000-8000-0000000000c2')='past_due');
select pg_temp.rec('15_trial_vencido_vira_suspenso',
  public.zt_refresh_subscription_status('b1000000-0000-4000-8000-0000000000c3')='suspended');

-- 4) Trial nasce no dia comercial e dura 14 dias.
select pg_temp.as_user('b1000000-0000-4000-8000-0000000000b3','aal1');
insert into zt_bc_ctx_nova select public.zt_create_company('BC Nova',null,false,null,null);
select pg_temp.rec('16_trial_nasce_no_dia_comercial', (
  select s.current_period_start=(select hoje from zt_bc_ctx) and s.current_period_end=(select hoje from zt_bc_ctx)+14 and s.status='trial'
    from public.subscriptions s where s.company_id=(select id from zt_bc_ctx_nova)));

-- 5) Admin (MFA): renovar com fim no dia comercial de hoje é aceito; ontem é recusado; vencida recomeça hoje.
select pg_temp.as_user('b1000000-0000-4000-8000-0000000000a1','aal2');
select pg_temp.rec('17_renovacao_ate_hoje_aceita',
  (public.zt_platform_renew_subscription('b1000000-0000-4000-8000-0000000000c2',(select hoje from zt_bc_ctx),'active','Teste do último dia'))
    @> jsonb_build_object('current_period_start',(select hoje from zt_bc_ctx),'current_period_end',(select hoje from zt_bc_ctx)));
select pg_temp.rec('18_renovacao_ate_ontem_recusada',
  pg_temp.err(format($q$select public.zt_platform_renew_subscription('b1000000-0000-4000-8000-0000000000c2',%L::date,'active','Ontem')$q$, (select hoje from zt_bc_ctx)-1))='22023');
select pg_temp.rec('19_limite_de_400_dias_no_dia_comercial',
  pg_temp.err(format($q$select public.zt_platform_renew_subscription('b1000000-0000-4000-8000-0000000000c2',%L::date,'active','Limite')$q$, (select hoje from zt_bc_ctx)+400))='ok'
  and pg_temp.err(format($q$select public.zt_platform_renew_subscription('b1000000-0000-4000-8000-0000000000c2',%L::date,'active','Limite')$q$, (select hoje from zt_bc_ctx)+401))='22023');
reset role;

do $$
declare failures text;
begin
  select string_agg(name||': '||coalesce(detail,''),E'\n' order by name) into failures from zt_bc_results where not ok;
  if failures is not null then raise exception 'SUBSCRIPTION_BUSINESS_CALENDAR_0120_FAILED: %',failures; end if;
  if (select count(*) from zt_bc_results)<>19 then raise exception 'SUBSCRIPTION_BUSINESS_CALENDAR_0120_INCOMPLETE: % checks',(select count(*) from zt_bc_results); end if;
end $$;
select 'SUBSCRIPTION_BUSINESS_CALENDAR_0120' as test,count(*) as checks,bool_and(ok) as all_ok,
  (select detail from zt_bc_results where name='05_hoje_comercial_e_o_de_brasilia') as relogio
  from zt_bc_results;
rollback;
