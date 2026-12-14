-- RENEWAL DESK — SUPABASE DATABASE SETUP
-- Jalankan seluruh skrip ini di Supabase Dashboard > SQL Editor.
-- Akses aplikasi dibatasi ke user yang tercatat di public.admins.

create extension if not exists pgcrypto;

create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.websites (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  domain text not null unique,
  customer text not null,
  start_date date,
  expiry_date date not null,
  price numeric(14,2) not null default 0 check (price >= 0),
  status text not null default 'active'
    check (status in ('active','suspended','pending')),
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists websites_expiry_date_idx on public.websites(expiry_date);
create index if not exists websites_status_idx on public.websites(status);
create index if not exists websites_customer_idx on public.websites(customer);

create table if not exists public.renewals (
  id uuid primary key default gen_random_uuid(),
  website_id uuid references public.websites(id) on delete set null,
  website_name text not null,
  domain text not null,
  old_expiry_date date not null,
  new_expiry_date date not null,
  days_added integer not null default 0,
  amount numeric(14,2) not null default 0 check (amount >= 0),
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists renewals_created_at_idx on public.renewals(created_at desc);
create index if not exists renewals_website_id_idx on public.renewals(website_id);

create table if not exists public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  website_id uuid references public.websites(id) on delete set null,
  action text not null,
  detail text not null,
  user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists activity_logs_created_at_idx on public.activity_logs(created_at desc);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_websites_updated_at on public.websites;
create trigger set_websites_updated_at
before update on public.websites
for each row execute function public.set_updated_at();

-- SECURITY DEFINER digunakan hanya untuk memeriksa keanggotaan admin,
-- tanpa membuka tabel admins untuk dibaca user lain.
create or replace function public.is_renewal_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.admins a where a.user_id = auth.uid()
  );
$$;

revoke all on function public.is_renewal_admin() from public;
grant execute on function public.is_renewal_admin() to authenticated;

-- Perpanjangan dilakukan di satu transaksi database.
create or replace function public.renew_website(
  p_website_id uuid,
  p_period text,
  p_custom_days integer default null,
  p_amount numeric default 0,
  p_notes text default null
)
returns date
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_site public.websites%rowtype;
  v_base_date date;
  v_new_date date;
  v_days integer;
begin
  if not public.is_renewal_admin() then
    raise exception 'Akses admin diperlukan.';
  end if;

  select * into v_site
  from public.websites
  where id = p_website_id
  for update;

  if not found then
    raise exception 'Website tidak ditemukan.';
  end if;

  if coalesce(p_amount, 0) < 0 then
    raise exception 'Nominal tidak boleh negatif.';
  end if;

  v_base_date := greatest(v_site.expiry_date, current_date);

  case p_period
    when '7d' then v_new_date := v_base_date + 7;
    when '30d' then v_new_date := v_base_date + 30;
    when '3m' then v_new_date := (v_base_date + interval '3 months')::date;
    when '6m' then v_new_date := (v_base_date + interval '6 months')::date;
    when '12m' then v_new_date := (v_base_date + interval '12 months')::date;
    when 'custom' then
      if p_custom_days is null or p_custom_days < 1 or p_custom_days > 3650 then
        raise exception 'Jumlah hari khusus harus antara 1 sampai 3650.';
      end if;
      v_new_date := v_base_date + p_custom_days;
    else
      raise exception 'Pilihan perpanjangan tidak valid.';
  end case;

  v_days := v_new_date - v_base_date;

  update public.websites
  set expiry_date = v_new_date,
      status = case when status = 'pending' then 'active' else status end
  where id = p_website_id;

  insert into public.renewals (
    website_id, website_name, domain, old_expiry_date,
    new_expiry_date, days_added, amount, notes, created_by
  ) values (
    v_site.id, v_site.name, v_site.domain, v_site.expiry_date,
    v_new_date, v_days, coalesce(p_amount, 0), p_notes, auth.uid()
  );

  insert into public.activity_logs (website_id, action, detail, user_id)
  values (
    v_site.id,
    'renew',
    'Masa aktif ' || v_site.domain || ' diperpanjang sampai ' || to_char(v_new_date, 'DD/MM/YYYY') || '.',
    auth.uid()
  );

  return v_new_date;
end;
$$;

grant execute on function public.renew_website(uuid, text, integer, numeric, text) to authenticated;

-- Aktifkan Row Level Security untuk semua tabel.
alter table public.admins enable row level security;
alter table public.websites enable row level security;
alter table public.renewals enable row level security;
alter table public.activity_logs enable row level security;

-- User hanya dapat membaca baris admin miliknya sendiri.
drop policy if exists "Admins can read own admin record" on public.admins;
create policy "Admins can read own admin record"
on public.admins for select
to authenticated
using (user_id = auth.uid());

-- Semua data operasional hanya dapat dikelola admin terdaftar.
drop policy if exists "Admins manage websites" on public.websites;
create policy "Admins manage websites"
on public.websites for all
to authenticated
using (public.is_renewal_admin())
with check (public.is_renewal_admin());

drop policy if exists "Admins read renewals" on public.renewals;
create policy "Admins read renewals"
on public.renewals for select
to authenticated
using (public.is_renewal_admin());

drop policy if exists "Admins insert renewals" on public.renewals;
create policy "Admins insert renewals"
on public.renewals for insert
to authenticated
with check (public.is_renewal_admin());

drop policy if exists "Admins read activity logs" on public.activity_logs;
create policy "Admins read activity logs"
on public.activity_logs for select
to authenticated
using (public.is_renewal_admin());

drop policy if exists "Admins insert activity logs" on public.activity_logs;
create policy "Admins insert activity logs"
on public.activity_logs for insert
to authenticated
with check (public.is_renewal_admin());

-- Hak SQL: role anon tidak diberi akses tabel aplikasi.
-- Role authenticated diberi hak dasar; RLS tetap membatasi baris yang dapat diakses.
grant usage on schema public to authenticated;
revoke all on public.admins, public.websites, public.renewals, public.activity_logs from anon;
grant select on public.admins to authenticated;
grant select, insert, update, delete on public.websites to authenticated;
grant select, insert on public.renewals to authenticated;
grant select, insert on public.activity_logs to authenticated;

-- ==========================================================
-- BUAT USER ADMIN:
-- 1) Buat user terlebih dahulu melalui Authentication > Users > Add user.
-- 2) Ganti email di bawah dengan email admin tersebut, lalu jalankan:
--
-- insert into public.admins (user_id)
-- select id from auth.users where email = 'admin@domainanda.com'
-- on conflict (user_id) do nothing;
--
-- Jangan aktifkan pendaftaran publik jika aplikasi hanya untuk admin.
-- ==========================================================
