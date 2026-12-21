-- Exported unchanged from the live migration history: 202610150002 m1_tenant_identity_rbac.
-- M1-002A foundation: tenancy, identity references, memberships and tenant RBAC.
grant m1_security_owner,m1_platform_owner,m1_iam_owner to postgres;
create table platform.tenants (
  id uuid primary key default gen_random_uuid(),
  slug extensions.citext not null unique,
  legal_name text not null check (char_length(btrim(legal_name)) between 1 and 200),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 120),
  country_code char(2) not null check (country_code::text ~ '^[A-Z]{2}$'),
  default_currency char(3) not null check (default_currency::text ~ '^[A-Z]{3}$'),
  timezone text not null check (char_length(timezone) between 1 and 64),
  lifecycle_state text not null default 'provisioning' check (lifecycle_state in ('provisioning','active','suspended','closed')),
  state_reason text check (state_reason is null or char_length(state_reason)<=500),
  state_changed_at timestamptz not null default statement_timestamp(),
  state_changed_by uuid not null,
  created_at timestamptz not null default statement_timestamp(),
  created_by uuid not null,
  updated_at timestamptz not null default statement_timestamp(),
  updated_by uuid not null,
  version bigint not null default 1 check (version>0),
  constraint tenants_slug_shape check (slug::text ~ '^[a-z0-9][a-z0-9-]{1,62}$')
);
alter table platform.tenants owner to m1_platform_owner;
create index tenants_lifecycle_id_idx on platform.tenants(lifecycle_state,id);
create index tenants_created_at_idx on platform.tenants(created_at);
create table iam.identity_refs (
  user_id uuid primary key references auth.users(id) on update restrict on delete restrict,
  email extensions.citext not null unique,
  email_verified_at timestamptz not null,
  identity_state text not null default 'active' check (identity_state in ('active','disabled')),
  last_synced_at timestamptz not null default statement_timestamp(),
  created_at timestamptz not null default statement_timestamp(),
  version bigint not null default 1 check (version>0),
  constraint identity_email_normalized check (email::text=lower(btrim(email::text)) and char_length(email::text)<=320)
);
alter table iam.identity_refs owner to m1_iam_owner;
create index identity_refs_state_user_idx on iam.identity_refs(identity_state,user_id);
alter table platform.tenants
  add constraint tenants_state_changed_by_fk foreign key(state_changed_by) references iam.identity_refs(user_id) on update restrict on delete restrict,
  add constraint tenants_created_by_fk foreign key(created_by) references iam.identity_refs(user_id) on update restrict on delete restrict,
  add constraint tenants_updated_by_fk foreign key(updated_by) references iam.identity_refs(user_id) on update restrict on delete restrict;
create table iam.memberships (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  user_id uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  state text not null default 'active' check (state in ('active','suspended','inactive')),
  state_reason text check (state_reason is null or char_length(state_reason)<=500),
  state_changed_at timestamptz not null default statement_timestamp(),
  state_changed_by uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  joined_at timestamptz not null default statement_timestamp(),
  ended_at timestamptz,
  created_at timestamptz not null default statement_timestamp(),
  created_by uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  updated_at timestamptz not null default statement_timestamp(),
  updated_by uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  version bigint not null default 1 check(version>0),
  unique(tenant_id,user_id), unique(tenant_id,id),
  constraint membership_ended_state check ((state='inactive')=(ended_at is not null))
);
alter table iam.memberships owner to m1_iam_owner;
create index memberships_user_state_tenant_idx on iam.memberships(user_id,state,tenant_id);
create index memberships_tenant_state_user_idx on iam.memberships(tenant_id,state,user_id);
create table iam.permissions (
  key text primary key check (key ~ '^[a-z][a-z0-9_.-]{1,99}$'),
  domain text not null,
  description text not null check(char_length(description) between 1 and 500),
  risk_level text not null check(risk_level in ('low','medium','high','critical')),
  assignable_to_tenant_roles boolean not null,
  created_at timestamptz not null default statement_timestamp(),
  retired_at timestamptz
);
alter table iam.permissions owner to m1_iam_owner;
create index permissions_domain_key_idx on iam.permissions(domain,key);
create table iam.roles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id) on update restrict on delete restrict,
  name extensions.citext not null check(char_length(btrim(name::text)) between 1 and 80),
  description text check(description is null or char_length(description)<=500),
  template_key text,
  is_owner_role boolean not null default false,
  is_system_managed boolean not null default false,
  state text not null default 'active' check(state in ('active','retired')),
  created_at timestamptz not null default statement_timestamp(),
  created_by uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  updated_at timestamptz not null default statement_timestamp(),
  updated_by uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  version bigint not null default 1 check(version>0),
  unique(tenant_id,id), unique(tenant_id,name)
);
alter table iam.roles owner to m1_iam_owner;
create unique index roles_one_active_owner_idx on iam.roles(tenant_id) where is_owner_role and state='active';
create index roles_tenant_state_name_idx on iam.roles(tenant_id,state,name);
create table iam.role_permissions (
  tenant_id uuid not null,
  role_id uuid not null,
  permission_key text not null references iam.permissions(key) on update restrict on delete restrict,
  created_at timestamptz not null default statement_timestamp(),
  created_by uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  primary key(tenant_id,role_id,permission_key),
  foreign key(tenant_id,role_id) references iam.roles(tenant_id,id) on update restrict on delete restrict
);
alter table iam.role_permissions owner to m1_iam_owner;
create index role_permissions_permission_idx on iam.role_permissions(tenant_id,permission_key,role_id);
create table iam.membership_roles (
  tenant_id uuid not null,
  membership_id uuid not null,
  role_id uuid not null,
  created_at timestamptz not null default statement_timestamp(),
  created_by uuid not null references iam.identity_refs(user_id) on update restrict on delete restrict,
  primary key(tenant_id,membership_id,role_id),
  foreign key(tenant_id,membership_id) references iam.memberships(tenant_id,id) on update restrict on delete restrict,
  foreign key(tenant_id,role_id) references iam.roles(tenant_id,id) on update restrict on delete restrict
);
alter table iam.membership_roles owner to m1_iam_owner;
create index membership_roles_role_idx on iam.membership_roles(tenant_id,role_id,membership_id);
revoke all on all tables in schema platform,iam from public,anon,authenticated;
revoke all on all sequences in schema platform,iam from public,anon,authenticated;
alter table platform.tenants enable row level security;
alter table platform.tenants force row level security;
alter table iam.identity_refs enable row level security;
alter table iam.identity_refs force row level security;
alter table iam.memberships enable row level security;
alter table iam.memberships force row level security;
alter table iam.permissions enable row level security;
alter table iam.permissions force row level security;
alter table iam.roles enable row level security;
alter table iam.roles force row level security;
alter table iam.role_permissions enable row level security;
alter table iam.role_permissions force row level security;
alter table iam.membership_roles enable row level security;
alter table iam.membership_roles force row level security;
create policy platform_owner_tenants on platform.tenants to m1_platform_owner using(true) with check(true);
create policy iam_owner_tenants_read on platform.tenants for select to m1_iam_owner using(true);
create policy security_owner_tenants_read on platform.tenants for select to m1_security_owner using(true);
create policy iam_owner_identity_refs on iam.identity_refs to m1_iam_owner using(true) with check(true);
create policy iam_owner_memberships on iam.memberships to m1_iam_owner using(true) with check(true);
create policy iam_owner_permissions on iam.permissions to m1_iam_owner using(true) with check(true);
create policy iam_owner_roles on iam.roles to m1_iam_owner using(true) with check(true);
create policy iam_owner_role_permissions on iam.role_permissions to m1_iam_owner using(true) with check(true);
create policy iam_owner_membership_roles on iam.membership_roles to m1_iam_owner using(true) with check(true);
create policy security_owner_identity_refs_read on iam.identity_refs for select to m1_security_owner using(true);
create policy security_owner_memberships_read on iam.memberships for select to m1_security_owner using(true);
create policy security_owner_permissions_read on iam.permissions for select to m1_security_owner using(true);
create policy security_owner_roles_read on iam.roles for select to m1_security_owner using(true);
create policy security_owner_role_permissions_read on iam.role_permissions for select to m1_security_owner using(true);
create policy security_owner_membership_roles_read on iam.membership_roles for select to m1_security_owner using(true);
grant select on platform.tenants to m1_iam_owner,m1_security_owner;
grant select on iam.identity_refs,iam.memberships,iam.permissions,iam.roles,iam.role_permissions,iam.membership_roles to m1_security_owner;
insert into iam.permissions(key,domain,description,risk_level,assignable_to_tenant_roles) values
 ('tenant.read','tenant','Read tenant profile','low',true),
 ('memberships.read','iam','Read tenant memberships','low',true),
 ('memberships.manage','iam','Manage tenant memberships','critical',true),
 ('roles.read','iam','Read tenant roles','low',true),
 ('roles.manage','iam','Manage tenant roles and grants','critical',true);
revoke m1_security_owner,m1_platform_owner,m1_iam_owner from postgres;
