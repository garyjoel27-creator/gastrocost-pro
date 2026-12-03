-- GastroCost PRO V23.0 — Migración SaaS Multi-Restaurante (Supabase PostgreSQL · Región UE)
-- Ejecutar completo en el SQL Editor de Supabase (Project Region: eu-central-1 Frankfurt)

create extension if not exists pgcrypto;

-- 1. Función reutilizable de auditoría temporal
create or replace function public.handle_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc'::text, now());
  return new;
end;
$$;

-- 2. Configuración pública de plataforma (marca, contacto WhatsApp/Email y datos LSSI-CE)
create table if not exists public.platform_config (
  id int primary key check (id = 1),
  brand_name text not null default 'GastroCost PRO',
  whatsapp text not null default '',
  support_email text not null default '',
  legal_name text not null default 'Titular Pendiente de Configurar',
  legal_nif text not null default 'Pendiente NIF/CIF',
  legal_address text not null default 'España',
  price_essential_eur numeric(8,2) not null default 29.00,
  price_pro_eur numeric(8,2) not null default 49.00,
  created_at timestamptz not null default timezone('utc'::text, now()),
  updated_at timestamptz not null default timezone('utc'::text, now())
);

insert into public.platform_config (id) values (1) on conflict (id) do nothing;

drop trigger if exists set_updated_at_platform_config on public.platform_config;
create trigger set_updated_at_platform_config
  before update on public.platform_config
  for each row execute function public.handle_updated_at();

-- 3. Tabla de restaurantes / licencias (1 cuenta = 1 restaurante aislado)
create table if not exists public.tenants (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  restaurant_name text not null default '',
  role text not null default 'tenant' check (role in ('tenant', 'superadmin')),
  plan text not null default 'essential' check (plan in ('essential', 'pro')),
  status text not null default 'suspended' check (status in ('active', 'suspended')),
  paid_until date not null default (current_date + 30),
  ai_scans_used int not null default 0,
  ai_scans_month text not null default to_char(timezone('utc'::text, now()), 'YYYY-MM'),
  ai_scans_limit int not null default 60,
  dpa_accepted_at timestamptz,
  dpa_version text,
  created_at timestamptz not null default timezone('utc'::text, now()),
  updated_at timestamptz not null default timezone('utc'::text, now())
);

drop trigger if exists set_updated_at_tenants on public.tenants;
create trigger set_updated_at_tenants
  before update on public.tenants
  for each row execute function public.handle_updated_at();

-- 4. Snapshots multi-dispositivo sincronizados (PC <-> iPad Cocina <-> Móvil)
create table if not exists public.tenant_snapshots (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  schema_version int not null default 13,
  db_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc'::text, now()),
  updated_at timestamptz not null default timezone('utc'::text, now())
);

drop trigger if exists set_updated_at_tenant_snapshots on public.tenant_snapshots;
create trigger set_updated_at_tenant_snapshots
  before update on public.tenant_snapshots
  for each row execute function public.handle_updated_at();

-- 5. Helper de rol superadmin sin recursión en políticas RLS
create or replace function public.is_superadmin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.tenants
    where id = auth.uid() and role = 'superadmin'
  );
$$;

-- 6. Trigger seguro al crearse un auth.user (si se registra alguien sin alta admin queda en 'suspended')
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.tenants (id, email, restaurant_name, role, plan, status, paid_until)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data->>'restaurant_name', ''),
    'tenant',
    'essential',
    'suspended',
    current_date - 10
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- 7. RPC seguro para que el restaurante registre la aceptación del DPA Art. 28 RGPD y su nombre
create or replace function public.accept_tenant_dpa(p_version text, p_restaurant text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := timezone('utc'::text, now());
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'error', 'No autenticado');
  end if;
  update public.tenants
  set
    dpa_accepted_at = v_now,
    dpa_version = coalesce(nullif(trim(p_version), ''), '2026.1'),
    restaurant_name = coalesce(nullif(trim(p_restaurant), ''), restaurant_name)
  where id = auth.uid();
  return jsonb_build_object('ok', true, 'dpa_accepted_at', v_now);
end;
$$;

-- 8. RPC atómico para validar Plan Pro + licencia activa (o <=5 días cortesía) + cupo IA mensual
create or replace function public.check_and_increment_ai_quota()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.tenants%rowtype;
  v_month text := to_char(timezone('utc'::text, now()), 'YYYY-MM');
  v_overdue int;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'code', 401, 'reason', 'Sesión no válida.');
  end if;

  select * into v_row from public.tenants where id = v_uid for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 403, 'reason', 'Restaurante no registrado.');
  end if;

  if v_row.role <> 'superadmin' then
    if v_row.status = 'suspended' then
      return jsonb_build_object('ok', false, 'code', 403, 'reason', 'Licencia pausada. Contacta con soporte para reactivarla.');
    end if;
    v_overdue := current_date - v_row.paid_until;
    if v_overdue > 5 then
      return jsonb_build_object('ok', false, 'code', 403, 'reason', 'Licencia vencida (superados los 5 días de cortesía).');
    end if;
    if v_row.plan <> 'pro' then
      return jsonb_build_object('ok', false, 'code', 403, 'reason', 'El escáner de fotos de albaranes es exclusivo del Plan Pro.');
    end if;
  end if;

  if v_row.ai_scans_month <> v_month then
    v_row.ai_scans_used := 0;
    v_row.ai_scans_month := v_month;
  end if;

  if v_row.role <> 'superadmin' and v_row.ai_scans_used >= v_row.ai_scans_limit then
    return jsonb_build_object(
      'ok', false,
      'code', 429,
      'reason', format('Has alcanzado tu cupo mensual de %s escaneos Pro. Usa PDF digital, Excel o espera al próximo mes.', v_row.ai_scans_limit),
      'used', v_row.ai_scans_used,
      'limit', v_row.ai_scans_limit,
      'remaining', 0
    );
  end if;

  update public.tenants
  set ai_scans_used = v_row.ai_scans_used + 1,
      ai_scans_month = v_month
  where id = v_uid;

  return jsonb_build_object(
    'ok', true,
    'used', v_row.ai_scans_used + 1,
    'limit', v_row.ai_scans_limit,
    'remaining', greatest(0, v_row.ai_scans_limit - (v_row.ai_scans_used + 1))
  );
end;
$$;

-- 9. Row Level Security (RLS) obligatorio en todas las tablas
alter table public.platform_config enable row level security;
alter table public.tenants enable row level security;
alter table public.tenant_snapshots enable row level security;

-- Políticas platform_config
drop policy if exists "platform_config_public_read" on public.platform_config;
create policy "platform_config_public_read"
  on public.platform_config for select
  to anon, authenticated
  using (true);

drop policy if exists "platform_config_superadmin_write" on public.platform_config;
create policy "platform_config_superadmin_write"
  on public.platform_config for all
  to authenticated
  using (public.is_superadmin())
  with check (public.is_superadmin());

-- Políticas tenants (ningún tenant puede auto-subirse de plan ni cambiar paid_until)
drop policy if exists "tenants_select_own_or_admin" on public.tenants;
create policy "tenants_select_own_or_admin"
  on public.tenants for select
  to authenticated
  using (auth.uid() = id or public.is_superadmin());

drop policy if exists "tenants_insert_admin_only" on public.tenants;
create policy "tenants_insert_admin_only"
  on public.tenants for insert
  to authenticated
  with check (public.is_superadmin());

drop policy if exists "tenants_update_admin_only" on public.tenants;
create policy "tenants_update_admin_only"
  on public.tenants for update
  to authenticated
  using (public.is_superadmin())
  with check (public.is_superadmin());

drop policy if exists "tenants_delete_admin_only" on public.tenants;
create policy "tenants_delete_admin_only"
  on public.tenants for delete
  to authenticated
  using (public.is_superadmin());

-- Políticas tenant_snapshots (aislamiento estricto por restaurante)
drop policy if exists "snapshots_own_or_admin" on public.tenant_snapshots;
create policy "snapshots_own_or_admin"
  on public.tenant_snapshots for all
  to authenticated
  using (auth.uid() = tenant_id or public.is_superadmin())
  with check (auth.uid() = tenant_id or public.is_superadmin());

-- 10. Bucket privado opcional para adjuntos de recetas/albaranes
insert into storage.buckets (id, name, public)
values ('tenant-media', 'tenant-media', false)
on conflict (id) do nothing;

drop policy if exists "tenant_media_select_own" on storage.objects;
create policy "tenant_media_select_own"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'tenant-media' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "tenant_media_insert_own" on storage.objects;
create policy "tenant_media_insert_own"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'tenant-media' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "tenant_media_delete_own" on storage.objects;
create policy "tenant_media_delete_own"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'tenant-media' and (storage.foldername(name))[1] = auth.uid()::text);
