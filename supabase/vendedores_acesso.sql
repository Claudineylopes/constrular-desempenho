-- aplicado em 22/12/2026 (migration vendedores_acesso)
alter table public.perfis add column if not exists vendedor_id text;
alter table public.perfis drop constraint perfis_papel_check;
alter table public.perfis add constraint perfis_papel_check check (papel = any (array['admin','gerente','geral','vendedor']));
create unique index if not exists perfis_vendedor_id_key on public.perfis(vendedor_id) where vendedor_id is not null;
create or replace function public.minha_loja() returns text language sql stable security definer set search_path to '' as $$
  select p.loja from public.perfis p where p.user_id = (select auth.uid()) and p.papel = 'gerente';
$$;
create or replace function public.meu_vendedor() returns text language sql stable security definer set search_path to '' as $$
  select p.vendedor_id from public.perfis p where p.user_id = (select auth.uid()) and p.papel = 'vendedor';
$$;
create policy "vendedor: ler o seu" on public.vendedores for select to authenticated using (id = (select public.meu_vendedor()));
create policy "vendedor: ler as suas metas" on public.metas for select to authenticated using (data->>'vendedorId' = (select public.meu_vendedor()));
create policy "vendedor: ler o seu acompanhamento" on public.acompanhamento for select to authenticated using (left(id, length((select public.meu_vendedor()))+1) = (select public.meu_vendedor()) || '_');
create policy "vendedor: ler as suas conversas" on public.conversas for select to authenticated using (
  data->>'vendedorId' = (select public.meu_vendedor()) and coalesce(data->>'privada','false') <> 'true' and coalesce(data->>'tipo','') <> 'ciente');
-- 22/12/2026 (migration service_role_grants): a função usuarios usa a service_role, que estava sem permissão nessas tabelas
grant select, insert, update, delete on public.perfis to service_role;
grant select on public.vendedores to service_role;
