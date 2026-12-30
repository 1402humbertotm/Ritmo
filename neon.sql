-- Já aplicado no branch production (br-late-thunder-b6pxjm0w). Fica aqui como cópia.
create table public.ritmo_docs (
  path text primary key,
  col text not null,
  dono uuid not null default auth.uid() references neon_auth."user"(id) on delete cascade,
  dados jsonb not null check (octet_length(dados::text) < 500000),
  check ((col in ('profiles','friends','challenges','joins','scores','shares') and path = col || '/' || dono::text)
      or (col = 'data/users/' || dono::text and path ~ ('^' || col || '/[^/]+$')))
);
create index ritmo_docs_col on public.ritmo_docs (col);
create index ritmo_docs_dono on public.ritmo_docs (dono);
create table public.ritmo_fotos (
  id text primary key check (id ~ '^[a-z0-9]{8,64}$'),
  dono uuid not null default auth.uid() references neon_auth."user"(id) on delete cascade,
  dados text not null check (dados ~ '^data:image/(jpeg|png|webp);base64,' and octet_length(dados) < 2000000)
);
create schema if not exists private;
create function private.me_adicionou(outro uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.ritmo_docs where path = 'friends/' || outro::text and dados->'ids' ? (select auth.uid())::text)
$$;
revoke all on function private.me_adicionou(uuid) from public;
grant usage on schema private to authenticated;
grant execute on function private.me_adicionou(uuid) to authenticated;
alter table public.ritmo_docs enable row level security;
alter table public.ritmo_fotos enable row level security;
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.ritmo_docs to authenticated;
grant select, insert, delete on public.ritmo_fotos to authenticated;
create policy ler on public.ritmo_docs for select to authenticated using (
  dono = (select auth.uid()) or col in ('profiles','friends','challenges','joins','scores')
  or (col = 'shares' and private.me_adicionou(dono)));
create policy criar on public.ritmo_docs for insert to authenticated with check (dono = (select auth.uid()));
create policy alterar on public.ritmo_docs for update to authenticated using (dono = (select auth.uid())) with check (dono = (select auth.uid()));
create policy apagar on public.ritmo_docs for delete to authenticated using (dono = (select auth.uid()));
create policy ver on public.ritmo_fotos for select to authenticated using (
  dono = (select auth.uid()) or exists (select 1 from public.ritmo_docs d where d.col = 'profiles' and d.dono = ritmo_fotos.dono and d.dados->>'photo' = ritmo_fotos.id));
create policy criar on public.ritmo_fotos for insert to authenticated with check (dono = (select auth.uid()));
create policy apagar on public.ritmo_fotos for delete to authenticated using (dono = (select auth.uid()));
