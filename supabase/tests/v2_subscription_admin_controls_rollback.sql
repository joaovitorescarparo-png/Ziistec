-- ZiisTec — 0121: cancelamento administrativo com motivo (B5) e fim do contorno de suspensão/cancelamento.
-- Reproduz o contorno da 0007 (proprietário cancela e reativa para sair de suspensão/cancelamento da ZiisTec):
-- sem a 0121 os itens 01–04 falham. Cria os próprios usuários. Destino: SOMENTE CI descartável ou local.
-- Termina em ROLLBACK.
begin;

create temp table zt_ac_results (name text primary key, ok boolean not null, detail text) on commit drop;
grant select, insert on zt_ac_results to authenticated, anon;
create temp table zt_ac_step (k text primary key, v text) on commit drop;
grant select, insert on zt_ac_step to authenticated;
create function pg_temp.rec(p_name text, p_ok boolean, p_detail text default null) returns void language sql as $$
  insert into zt_ac_results(name,ok,detail) values(p_name,coalesce(p_ok,false),left(p_detail,600));
$$;
create function pg_temp.as_user(p_user uuid, p_aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text,''), true);
  perform set_config('request.jwt.claims', json_build_object('sub',p_user,'role','authenticated','aal',p_aal)::text, true);
end $$;
create function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end $$;
create function pg_temp.val(p_sql text) returns text language plpgsql as $$
declare v text;
begin
  execute p_sql into v;
  return v;
exception when others then
  return 'ERR:'||sqlstate;
end $$;

-- a1 admin; o1 dono de c1–c6; o2 dono de c7; t1 técnico de c1.
insert into auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) values
  ('b2000000-0000-4000-8000-0000000000a1','authenticated','authenticated','ac.admin@exemplo.invalid',now(),'{}','{}',now(),now()),
  ('b2000000-0000-4000-8000-0000000000b1','authenticated','authenticated','ac.dono@exemplo.invalid',now(),'{}','{}',now(),now()),
  ('b2000000-0000-4000-8000-0000000000b2','authenticated','authenticated','ac.dono2@exemplo.invalid',now(),'{}','{}',now(),now()),
  ('b2000000-0000-4000-8000-0000000000d1','authenticated','authenticated','ac.tecnico@exemplo.invalid',now(),'{}','{}',now(),now());
insert into public.profiles(id,email,is_platform_admin) values
  ('b2000000-0000-4000-8000-0000000000a1','ac.admin@exemplo.invalid',true)
  on conflict (id) do update set is_platform_admin=true;
insert into public.profiles(id,email) values
  ('b2000000-0000-4000-8000-0000000000b1','ac.dono@exemplo.invalid'),
  ('b2000000-0000-4000-8000-0000000000b2','ac.dono2@exemplo.invalid'),
  ('b2000000-0000-4000-8000-0000000000d1','ac.tecnico@exemplo.invalid')
  on conflict (id) do nothing;
insert into public.companies(id,name) values
  ('b2000000-0000-4000-8000-0000000000c1','AC Suspensa'),
  ('b2000000-0000-4000-8000-0000000000c2','AC Cancelada pela ZiisTec'),
  ('b2000000-0000-4000-8000-0000000000c3','AC Cancelada pelo status antigo'),
  ('b2000000-0000-4000-8000-0000000000c4','AC Autoatendimento'),
  ('b2000000-0000-4000-8000-0000000000c5','AC Vencida'),
  ('b2000000-0000-4000-8000-0000000000c6','AC Cancelada antes da 0121'),
  ('b2000000-0000-4000-8000-0000000000c7','AC Outra empresa');
insert into public.company_members(company_id,user_id,role,status) values
  ('b2000000-0000-4000-8000-0000000000c1','b2000000-0000-4000-8000-0000000000b1','owner','active'),
  ('b2000000-0000-4000-8000-0000000000c2','b2000000-0000-4000-8000-0000000000b1','owner','active'),
  ('b2000000-0000-4000-8000-0000000000c3','b2000000-0000-4000-8000-0000000000b1','owner','active'),
  ('b2000000-0000-4000-8000-0000000000c4','b2000000-0000-4000-8000-0000000000b1','owner','active'),
  ('b2000000-0000-4000-8000-0000000000c5','b2000000-0000-4000-8000-0000000000b1','owner','active'),
  ('b2000000-0000-4000-8000-0000000000c6','b2000000-0000-4000-8000-0000000000b1','owner','active'),
  ('b2000000-0000-4000-8000-0000000000c7','b2000000-0000-4000-8000-0000000000b2','owner','active'),
  ('b2000000-0000-4000-8000-0000000000c1','b2000000-0000-4000-8000-0000000000d1','technician','active');
insert into public.subscriptions(company_id,status,current_period_start,current_period_end,canceled_at)
select c, s::public.zt_sub_status, (now() at time zone 'America/Sao_Paulo')::date-10, (now() at time zone 'America/Sao_Paulo')::date+e, ca
  from (values
    ('b2000000-0000-4000-8000-0000000000c1'::uuid,'active',20,null::timestamptz),
    ('b2000000-0000-4000-8000-0000000000c2'::uuid,'active',20,null),
    ('b2000000-0000-4000-8000-0000000000c3'::uuid,'trial',10,null),
    ('b2000000-0000-4000-8000-0000000000c4'::uuid,'active',20,null),
    ('b2000000-0000-4000-8000-0000000000c5'::uuid,'active',-1,null),
    ('b2000000-0000-4000-8000-0000000000c6'::uuid,'canceled',20,now()-interval '2 days'),
    ('b2000000-0000-4000-8000-0000000000c7'::uuid,'active',20,null)
  ) as t(c,s,e,ca);

set local role authenticated;
select pg_temp.as_user('b2000000-0000-4000-8000-0000000000b1','aal1');
insert into public.clients(company_id,name) values ('b2000000-0000-4000-8000-0000000000c2','Cliente preservado');

-- Admin (MFA) suspende c1 e cancela c2 (RPC nova, com motivo) e c3 (status antigo, sem motivo).
select pg_temp.as_user('b2000000-0000-4000-8000-0000000000a1','aal2');
select public.zt_platform_set_subscription_status('b2000000-0000-4000-8000-0000000000c1','suspended');
select pg_temp.rec('00_admin_cancela_com_motivo',
  pg_temp.val($q$select public.zt_platform_cancel_subscription('b2000000-0000-4000-8000-0000000000c2','Inadimplência após 3 avisos')->>'status'$q$)='canceled');
select public.zt_platform_set_subscription_status('b2000000-0000-4000-8000-0000000000c3','canceled');

-- 1) Contorno da 0007: o proprietário não sai da suspensão nem do cancelamento da ZiisTec.
select pg_temp.as_user('b2000000-0000-4000-8000-0000000000b1','aal1');
select pg_temp.rec('01_dono_nao_cancela_suspensa',
  pg_temp.err($q$select public.zt_cancel_subscription('b2000000-0000-4000-8000-0000000000c1')$q$)='42501');
-- Mutação e conferência em comandos separados: a função de leitura é STABLE e não veria a mudança do mesmo comando.
insert into zt_ac_step values ('02', pg_temp.err($q$select public.zt_reactivate_subscription('b2000000-0000-4000-8000-0000000000c1')$q$));
select pg_temp.rec('02_suspensa_continua_bloqueada',
  (select v from zt_ac_step where k='02')='ok'
  and not public.zt_subscription_can_write('b2000000-0000-4000-8000-0000000000c1'));
select pg_temp.rec('03_dono_nao_reativa_cancelamento_da_ziistec',
  pg_temp.err($q$select public.zt_reactivate_subscription('b2000000-0000-4000-8000-0000000000c2')$q$)='42501'
  and not public.zt_subscription_can_write('b2000000-0000-4000-8000-0000000000c2'));
select pg_temp.rec('04_dono_nao_reativa_cancelamento_pelo_status_antigo',
  pg_temp.err($q$select public.zt_reactivate_subscription('b2000000-0000-4000-8000-0000000000c3')$q$)='42501');

-- 2) Cancelamento da ZiisTec preserva dados e período; bloqueia escrita.
select pg_temp.rec('05_cancelada_preserva_dados_e_bloqueia_escrita',
  exists(select 1 from public.clients where company_id='b2000000-0000-4000-8000-0000000000c2' and name='Cliente preservado')
  and pg_temp.err($q$insert into public.clients(company_id,name) values('b2000000-0000-4000-8000-0000000000c2','Novo')$q$)='42501'
  and (select current_period_end=(now() at time zone 'America/Sao_Paulo')::date+20 and canceled_at is not null
         from public.subscriptions where company_id='b2000000-0000-4000-8000-0000000000c2'));

-- 3) Autoatendimento continua: dono cancela a própria assinatura liberada e desfaz o próprio cancelamento.
select pg_temp.rec('06_dono_cancela_assinatura_liberada',
  public.zt_cancel_subscription('b2000000-0000-4000-8000-0000000000c4')='canceled'
  and public.zt_cancel_subscription('b2000000-0000-4000-8000-0000000000c4')='canceled');
insert into zt_ac_step values ('07', pg_temp.val($q$select public.zt_reactivate_subscription('b2000000-0000-4000-8000-0000000000c4')$q$));
select pg_temp.rec('07_dono_reativa_o_proprio_cancelamento',
  (select v from zt_ac_step where k='07') in ('trial','active')
  and public.zt_subscription_can_write('b2000000-0000-4000-8000-0000000000c4'));
select pg_temp.rec('08_dono_nao_cancela_vencida_nem_reativa_legado',
  public.zt_refresh_subscription_status('b2000000-0000-4000-8000-0000000000c5')='past_due'
  and pg_temp.err($q$select public.zt_cancel_subscription('b2000000-0000-4000-8000-0000000000c5')$q$)='42501'
  and pg_temp.err($q$select public.zt_reactivate_subscription('b2000000-0000-4000-8000-0000000000c6')$q$)='42501');
select pg_temp.rec('09_dono_nao_cancela_outra_empresa',
  pg_temp.err($q$select public.zt_cancel_subscription('b2000000-0000-4000-8000-0000000000c7')$q$)='42501');

-- 4) Dono cancela; a ZiisTec cancela por cima: a reativação passa a ser só da ZiisTec.
select public.zt_cancel_subscription('b2000000-0000-4000-8000-0000000000c4');
select pg_temp.as_user('b2000000-0000-4000-8000-0000000000a1','aal2');
select pg_temp.rec('10_admin_cancela_por_cima_do_dono',
  pg_temp.val($q$select public.zt_platform_cancel_subscription('b2000000-0000-4000-8000-0000000000c4','Encerramento combinado')->>'changed'$q$)='true');
select pg_temp.as_user('b2000000-0000-4000-8000-0000000000b1','aal1');
select pg_temp.rec('11_dono_nao_desfaz_cancelamento_por_cima',
  pg_temp.err($q$select public.zt_reactivate_subscription('b2000000-0000-4000-8000-0000000000c4')$q$)='42501');

-- 5) Só admin com MFA cancela pela ZiisTec; motivo validado; repetição idempotente.
select pg_temp.rec('12_dono_nao_usa_cancelamento_admin',
  pg_temp.err($q$select public.zt_platform_cancel_subscription('b2000000-0000-4000-8000-0000000000c7','Tentativa do dono')$q$)='42501');
select pg_temp.as_user('b2000000-0000-4000-8000-0000000000d1','aal1');
select pg_temp.rec('13_tecnico_nao_usa_cancelamento_admin',
  pg_temp.err($q$select public.zt_platform_cancel_subscription('b2000000-0000-4000-8000-0000000000c1','Tentativa do técnico')$q$)='42501');
select pg_temp.as_user('b2000000-0000-4000-8000-0000000000a1','aal1');
select pg_temp.rec('14_admin_sem_mfa_negado',
  pg_temp.err($q$select public.zt_platform_cancel_subscription('b2000000-0000-4000-8000-0000000000c7','Sem MFA')$q$)='42501');
select pg_temp.as_user('b2000000-0000-4000-8000-0000000000a1','aal2');
select pg_temp.rec('15_motivo_obrigatorio_3_a_500',
  pg_temp.err($q$select public.zt_platform_cancel_subscription('b2000000-0000-4000-8000-0000000000c7',null)$q$)='22023'
  and pg_temp.err($q$select public.zt_platform_cancel_subscription('b2000000-0000-4000-8000-0000000000c7','  ab ')$q$)='22023'
  and pg_temp.err(format($q$select public.zt_platform_cancel_subscription('b2000000-0000-4000-8000-0000000000c7',%L)$q$, repeat('x',501)))='22023'
  and (select status from public.subscriptions where company_id='b2000000-0000-4000-8000-0000000000c7')='active');
select pg_temp.rec('16_empresa_inexistente',
  pg_temp.err($q$select public.zt_platform_cancel_subscription('b2000000-0000-4000-8000-0000000000ff','Sem empresa')$q$)='P0002');
select pg_temp.rec('17_repeticao_nao_duplica_auditoria',
  pg_temp.val($q$select public.zt_platform_cancel_subscription('b2000000-0000-4000-8000-0000000000c2','Retry')->>'changed'$q$)='false'
  and (select count(*) from public.platform_audit_logs where company_id='b2000000-0000-4000-8000-0000000000c2' and action='subscription_canceled')=1);

-- 6) Auditoria: antes/depois, motivo, autor e o rastro do autoatendimento.
select pg_temp.rec('18_auditoria_do_cancelamento_admin', exists(
  select 1 from public.platform_audit_logs a join public.subscriptions s on s.company_id=a.company_id
   where a.company_id='b2000000-0000-4000-8000-0000000000c2' and a.action='subscription_canceled'
     and a.actor_id='b2000000-0000-4000-8000-0000000000a1'
     and a.before_data->>'status'='active' and a.after_data->>'status'='canceled'
     and a.after_data->>'reason'='Inadimplência após 3 avisos'
     and (a.after_data->>'canceled_at')::timestamptz=s.canceled_at));
select pg_temp.rec('19_auditoria_do_autoatendimento',
  (select count(*) from public.platform_audit_logs where company_id='b2000000-0000-4000-8000-0000000000c4'
     and action='subscription_canceled_by_owner' and actor_id='b2000000-0000-4000-8000-0000000000b1')=2
  and (select count(*) from public.platform_audit_logs where company_id='b2000000-0000-4000-8000-0000000000c4'
     and action='subscription_reactivated_by_owner')=1);

-- 7) A ZiisTec reativa o que cancelou; depois disso o autoatendimento volta ao normal.
select public.zt_platform_set_subscription_status('b2000000-0000-4000-8000-0000000000c2','active');
select pg_temp.as_user('b2000000-0000-4000-8000-0000000000b1','aal1');
insert into zt_ac_step values ('20', pg_temp.val($q$select public.zt_cancel_subscription('b2000000-0000-4000-8000-0000000000c2')::text||'/'||public.zt_reactivate_subscription('b2000000-0000-4000-8000-0000000000c2')::text$q$));
select pg_temp.rec('20_reativacao_pela_ziistec_libera',
  (select v from zt_ac_step where k='20') in ('canceled/trial','canceled/active')
  and public.zt_subscription_can_write('b2000000-0000-4000-8000-0000000000c2'));
reset role;

-- 8) Superfície: anon sem execução; nenhum cliente lê ou grava a auditoria.
select pg_temp.rec('21_privilegios', pg_temp.val($q$select
  has_function_privilege('authenticated','public.zt_platform_cancel_subscription(uuid,text)','execute')
  and not has_function_privilege('anon','public.zt_platform_cancel_subscription(uuid,text)','execute')
  and (select prosecdef and proconfig::text like '%search_path=%' from pg_proc
        where oid='public.zt_platform_cancel_subscription(uuid,text)'::regprocedure)$q$)='true');
set local role authenticated;
select pg_temp.as_user('b2000000-0000-4000-8000-0000000000b1','aal1');
select pg_temp.rec('22_dono_nao_le_nem_grava_auditoria',
  (select count(*) from public.platform_audit_logs where company_id='b2000000-0000-4000-8000-0000000000c4')=0
  and pg_temp.err($q$insert into public.platform_audit_logs(actor_id,company_id,action,after_data) values('b2000000-0000-4000-8000-0000000000b1','b2000000-0000-4000-8000-0000000000c2','subscription_canceled_by_owner','{}')$q$)='42501');
reset role;

do $$
declare failures text;
begin
  select string_agg(name||': '||coalesce(detail,''),E'\n' order by name) into failures from zt_ac_results where not ok;
  if failures is not null then raise exception 'SUBSCRIPTION_ADMIN_CONTROLS_0121_FAILED: %',failures; end if;
  if (select count(*) from zt_ac_results)<>23 then raise exception 'SUBSCRIPTION_ADMIN_CONTROLS_0121_INCOMPLETE: % checks',(select count(*) from zt_ac_results); end if;
end $$;
select 'SUBSCRIPTION_ADMIN_CONTROLS_0121' as test,count(*) as checks,bool_and(ok) as all_ok from zt_ac_results;
rollback;
