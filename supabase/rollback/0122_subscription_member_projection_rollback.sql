-- Rollback da 0122: devolve p_subs_select ao texto da 0029 (qualquer membro ativo lê a linha) e remove a RPC.
-- Não toca em dados. O frontend desta versão continua funcionando sem a RPC (cai no select direto).
begin;

alter policy p_subs_select on public.subscriptions
  using (public.zt_is_member(company_id) or public.zt_is_platform_admin());

drop function if exists public.zt_company_subscription(uuid);

commit;
