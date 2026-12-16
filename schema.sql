-- Executar no SQL Editor de um projeto Supabase novo.
create extension if not exists btree_gist;
create table public.admin_users (user_id uuid primary key references auth.users(id) on delete cascade);
create table public.services (id bigint generated always as identity primary key, name text unique not null, duration_minutes int not null check(duration_minutes between 15 and 180), price_eur numeric(8,2) not null check(price_eur >= 0), active boolean not null default true);
insert into public.services(name,duration_minutes,price_eur) values ('Corte de cabelo',30,12),('Degradê',40,14),('Barba',30,8),('Corte + barba',45,18);
create table public.bookings (
 id uuid primary key default gen_random_uuid(), day date not null, start_time time not null, end_time time not null,
 service_id bigint not null references public.services(id), customer_name text not null, customer_phone text not null,
 status text not null default 'confirmed' check(status in ('confirmed','cancelled')),
 created_at timestamptz not null default now(),
 constraint valid_interval check(end_time > start_time),
 constraint no_overlapping_bookings exclude using gist (tsrange(day+start_time,day+end_time,'[)') with &&) where (status='confirmed')
);
create index bookings_day_idx on public.bookings(day);
create table public.gallery(id uuid primary key default gen_random_uuid(), image_url text not null, created_at timestamptz not null default now());
create or replace function public.is_admin() returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.admin_users where user_id=(select auth.uid())) $$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;
alter table public.admin_users enable row level security;
alter table public.services enable row level security;
alter table public.bookings enable row level security;
alter table public.gallery enable row level security;
create policy "services public" on public.services for select to anon,authenticated using (active or public.is_admin());
create policy "services admin" on public.services for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "bookings admin read" on public.bookings for select to authenticated using (public.is_admin());
create policy "bookings admin update" on public.bookings for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "gallery public" on public.gallery for select to anon,authenticated using (true);
create policy "gallery admin" on public.gallery for all to authenticated using (public.is_admin()) with check (public.is_admin());
-- Vista pública: só intervalos ocupados, sem dados pessoais.
create view public.occupied_slots with (security_invoker=false) as select day,start_time,end_time from public.bookings where status='confirmed' and day between (now() at time zone 'Europe/Lisbon')::date and ((now() at time zone 'Europe/Lisbon')::date + 30);
revoke all on public.occupied_slots from public;
grant select on public.occupied_slots to anon,authenticated;
-- RPC transacional: a exclusão GiST impede reservas simultâneas sobrepostas.
create or replace function public.create_booking(p_day date,p_start time,p_service_id bigint,p_name text,p_phone text)
returns uuid language plpgsql security definer set search_path='' as $$
declare s public.services%rowtype; finish time; new_id uuid; local_now timestamp;
begin
 select * into s from public.services where id=p_service_id and active=true;
 if not found then raise exception 'Serviço indisponível'; end if;
 if length(btrim(p_name)) not between 2 and 100 or p_phone !~ '^\+?[0-9 ]{9,16}$' then raise exception 'Dados de contacto inválidos'; end if;
 local_now := now() at time zone 'Europe/Lisbon';
 if p_day < local_now::date or p_day > local_now::date+30 or (p_day+p_start) <= local_now then raise exception 'Data indisponível'; end if;
 if extract(dow from p_day) not between 1 and 6 then raise exception 'Dia encerrado'; end if;
 if extract(minute from p_start) not in (0,30) then raise exception 'Hora inválida'; end if;
 finish := p_start + make_interval(mins=>s.duration_minutes);
 if not ((p_start >= time '10:00' and finish <= time '13:00') or (p_start >= time '15:00' and finish <= time '19:00')) then raise exception 'Fora do horário'; end if;
 insert into public.bookings(day,start_time,end_time,service_id,customer_name,customer_phone)
 values(p_day,p_start,finish,p_service_id,btrim(p_name),btrim(p_phone)) returning id into new_id;
 return new_id;
exception when exclusion_violation then raise exception 'Este horário já foi ocupado';
end $$;
revoke all on function public.create_booking(date,time,bigint,text,text) from public;
grant execute on function public.create_booking(date,time,bigint,text,text) to anon,authenticated;
-- Criar um utilizador no Authentication > Users e associar o UUID:
-- insert into public.admin_users(user_id) values ('UUID-DO-UTILIZADOR');
-- IMPORTANTE: ativar proteção anti-abuso / CAPTCHA no Supabase antes de abrir ao público.

-- V4: períodos indisponíveis geridos pelo barbeiro.
create table public.blocked_periods (
 id uuid primary key default gen_random_uuid(), day date not null,
 start_time time not null, end_time time not null, reason text not null default '',
 created_at timestamptz not null default now(),
 constraint valid_block check (end_time > start_time),
 constraint no_overlapping_blocks exclude using gist (tsrange(day+start_time,day+end_time,'[)') with &&)
);
alter table public.blocked_periods enable row level security;
create policy "blocks admin read" on public.blocked_periods for select to authenticated using (public.is_admin());
create policy "blocks admin delete" on public.blocked_periods for delete to authenticated using (public.is_admin());
-- Disponibilidade pública sem dados pessoais nem motivos dos bloqueios.
create or replace view public.occupied_slots with (security_invoker=false) as
 select day,start_time,end_time from public.bookings where status='confirmed' and day between (now() at time zone 'Europe/Lisbon')::date and ((now() at time zone 'Europe/Lisbon')::date + 30)
 union all
 select day,start_time,end_time from public.blocked_periods where day between (now() at time zone 'Europe/Lisbon')::date and ((now() at time zone 'Europe/Lisbon')::date + 30);
revoke all on public.occupied_slots from public;
grant select on public.occupied_slots to anon,authenticated;
-- Bloqueios e reservas obtêm o mesmo bloqueio transacional por dia.
create or replace function public.add_block(p_day date,p_start time,p_end time,p_reason text default '')
returns uuid language plpgsql security definer set search_path='' as $$
declare new_id uuid;
begin
 if not public.is_admin() then raise exception 'Sem autorização'; end if;
 if p_end<=p_start or p_day < (now() at time zone 'Europe/Lisbon')::date then raise exception 'Período inválido'; end if;
 perform pg_advisory_xact_lock(hashtext(p_day::text));
 if exists(select 1 from public.bookings where day=p_day and status='confirmed' and start_time<p_end and end_time>p_start) then
   raise exception 'Existem marcações neste período';
 end if;
 insert into public.blocked_periods(day,start_time,end_time,reason) values(p_day,p_start,p_end,left(coalesce(p_reason,''),100)) returning id into new_id;
 return new_id;
end $$;
revoke all on function public.add_block(date,time,time,text) from public;
grant execute on function public.add_block(date,time,time,text) to authenticated;
-- Atualizar RPC de reservas com bloqueio contra períodos indisponíveis.
create or replace function public.create_booking(p_day date,p_start time,p_service_id bigint,p_name text,p_phone text)
returns uuid language plpgsql security definer set search_path='' as $$
declare s public.services%rowtype; finish time; new_id uuid; local_now timestamp;
begin
 select * into s from public.services where id=p_service_id and active=true;
 if not found then raise exception 'Serviço indisponível'; end if;
 if length(btrim(p_name)) not between 2 and 100 or p_phone !~ '^\+?[0-9 ]{9,16}$' then raise exception 'Dados de contacto inválidos'; end if;
 local_now := now() at time zone 'Europe/Lisbon';
 if p_day < local_now::date or p_day > local_now::date+30 or (p_day+p_start) <= local_now then raise exception 'Data indisponível'; end if;
 if extract(dow from p_day) not between 1 and 6 then raise exception 'Dia encerrado'; end if;
 if extract(minute from p_start) not in (0,30) or extract(second from p_start)<>0 then raise exception 'Hora inválida'; end if;
 finish := p_start + make_interval(mins=>s.duration_minutes);
 if not ((p_start >= time '10:00' and finish <= time '13:00') or (p_start >= time '15:00' and finish <= time '19:00')) then raise exception 'Fora do horário'; end if;
 perform pg_advisory_xact_lock(hashtext(p_day::text));
 if exists(select 1 from public.blocked_periods where day=p_day and start_time<finish and end_time>p_start) then raise exception 'Horário bloqueado'; end if;
 insert into public.bookings(day,start_time,end_time,service_id,customer_name,customer_phone)
 values(p_day,p_start,finish,p_service_id,btrim(p_name),btrim(p_phone)) returning id into new_id;
 return new_id;
exception when exclusion_violation then raise exception 'Este horário já foi ocupado';
end $$;
