-- The parts of a new Supabase project that the migrations rely on, so the
-- schema builds on plain PostgreSQL. For the ready checks only.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role authenticator login;
create role supabase_auth_admin login superuser;
create role supabase_storage_admin nologin;
grant anon, authenticated, service_role to authenticator;
alter role supabase_auth_admin set search_path = auth;
create schema extensions;
create extension pgcrypto with schema extensions;
create extension "uuid-ossp" with schema extensions;
create extension citext with schema extensions;
create extension pg_trgm with schema extensions;
create schema auth;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets, name text, owner uuid, metadata jsonb, created_at timestamptz default now());
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public, storage, extensions to anon, authenticated, service_role;
grant all on all tables in schema storage to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
