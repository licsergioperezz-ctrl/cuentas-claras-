-- Cuentas Claras: pega TODO este archivo en Supabase > SQL Editor y pulsa "Run".

create table public.debts (
  id            uuid primary key default gen_random_uuid(),
  concept       text not null check (length(concept) between 1 and 80),
  amount_cents  bigint not null check (amount_cents between 1 and 100000000000),
  creator_id    uuid not null,
  debtor_id     uuid,
  creditor_id   uuid,
  debtor_name   text,
  creditor_name text,
  invite_code   text not null unique,
  created_at    timestamptz not null default now(),
  check (debtor_id is distinct from creditor_id)
);

create table public.payments (
  id              uuid primary key default gen_random_uuid(),
  debt_id         uuid not null references public.debts on delete cascade,
  amount_cents    bigint not null check (amount_cents > 0),
  note            text not null default '' check (length(note) <= 140),
  paid_on         date not null,
  proposed_by     uuid not null,
  debtor_ok_at    timestamptz,
  creditor_ok_at  timestamptz,
  rejected_at     timestamptz,
  cancelled_at    timestamptz,
  created_at      timestamptz not null default now()
);
create index on public.payments (debt_id);

-- Nadie lee ni escribe las tablas directamente: todo pasa por las funciones de abajo.
alter table public.debts enable row level security;
alter table public.payments enable row level security;
revoke all on public.debts, public.payments from anon, authenticated;

create function public.my_data() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(
    to_jsonb(d)
      - 'invite_code'
      || jsonb_build_object(
        'invite_code', case when d.debtor_id is null or d.creditor_id is null then d.invite_code end,
        'payments', coalesce((select jsonb_agg(to_jsonb(p) order by p.paid_on desc, p.created_at desc)
                              from payments p where p.debt_id = d.id), '[]'::jsonb))
    order by d.created_at desc), '[]'::jsonb)
  from debts d
  where auth.uid() in (d.debtor_id, d.creditor_id)
$$;

create function public.create_debt(p_concept text, p_amount_cents bigint, p_i_owe boolean, p_name text)
returns text language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  code text := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  nm text := left(trim(p_name), 40);
begin
  if me is null then raise exception 'Inicia sesión de nuevo'; end if;
  if coalesce(nm, '') = '' or coalesce(trim(p_concept), '') = '' or p_i_owe is null then
    raise exception 'Faltan datos';
  end if;
  insert into debts (concept, amount_cents, creator_id, debtor_id, creditor_id, debtor_name, creditor_name, invite_code)
  values (trim(p_concept), p_amount_cents, me,
          case when p_i_owe then me end, case when not p_i_owe then me end,
          case when p_i_owe then nm end, case when not p_i_owe then nm end, code);
  return code;
end $$;

create function public.preview_invite(p_code text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('concept', concept, 'amount_cents', amount_cents,
           'from', coalesce(debtor_name, creditor_name), 'you_owe', debtor_id is null)
  from debts
  where auth.uid() is not null and invite_code = upper(trim(p_code))
    and (debtor_id is null or creditor_id is null) and creator_id <> auth.uid()
$$;

-- Aceptar la invitación = la segunda persona autoriza la deuda.
create function public.join_debt(p_code text, p_name text) returns void
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  nm text := left(trim(p_name), 40);
  d debts;
begin
  if me is null then raise exception 'Inicia sesión de nuevo'; end if;
  if coalesce(nm, '') = '' then raise exception 'Escribe tu nombre'; end if;
  select * into d from debts where invite_code = upper(trim(p_code)) for update;
  if not found or (d.debtor_id is not null and d.creditor_id is not null) then
    raise exception 'El código no existe o ya se usó';
  end if;
  if d.creator_id = me then raise exception 'No puedes aceptar tu propia deuda'; end if;
  if d.debtor_id is null then
    update debts set debtor_id = me, debtor_name = nm where id = d.id;
  else
    update debts set creditor_id = me, creditor_name = nm where id = d.id;
  end if;
end $$;

create function public.add_payment(p_debt uuid, p_amount_cents bigint, p_note text, p_paid_on date)
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  d debts;
  used bigint;
begin
  select * into d from debts where id = p_debt for update;
  if not found or me is null or (me is distinct from d.debtor_id and me is distinct from d.creditor_id) then
    raise exception 'No tienes acceso a esta deuda';
  end if;
  if d.debtor_id is null or d.creditor_id is null then
    raise exception 'La otra persona todavía no acepta la deuda';
  end if;
  -- Confirmados + pendientes no pueden pasar del total.
  select coalesce(sum(amount_cents), 0) into used from payments
   where debt_id = d.id and rejected_at is null and cancelled_at is null;
  if p_amount_cents > d.amount_cents - used then
    raise exception 'El abono supera lo que falta (contando los pendientes)';
  end if;
  insert into payments (debt_id, amount_cents, note, paid_on, proposed_by, debtor_ok_at, creditor_ok_at)
  values (d.id, p_amount_cents, coalesce(trim(p_note), ''), p_paid_on, me,
          case when me = d.debtor_id then now() end,
          case when me = d.creditor_id then now() end);
end $$;

-- Solo la OTRA persona puede autorizar o rechazar.
create function public.respond_payment(p_payment uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  p payments;
  d debts;
begin
  select * into p from payments where id = p_payment for update;
  if found then select * into d from debts where id = p.debt_id; end if;
  if d.id is null or me is null or (me is distinct from d.debtor_id and me is distinct from d.creditor_id) then
    raise exception 'No tienes acceso a este abono';
  end if;
  if me = p.proposed_by then raise exception 'La otra persona debe autorizarlo'; end if;
  if p.rejected_at is not null or p.cancelled_at is not null
     or (p.debtor_ok_at is not null and p.creditor_ok_at is not null) then
    raise exception 'Este abono ya fue resuelto';
  end if;
  if p_approve is null then raise exception 'Faltan datos'; end if;
  if not p_approve then
    update payments set rejected_at = now() where id = p.id;
  elsif me = d.debtor_id then
    update payments set debtor_ok_at = now() where id = p.id;
  else
    update payments set creditor_ok_at = now() where id = p.id;
  end if;
end $$;

create function public.cancel_payment(p_payment uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update payments set cancelled_at = now()
   where id = p_payment and proposed_by = auth.uid()
     and rejected_at is null and cancelled_at is null
     and (debtor_ok_at is null or creditor_ok_at is null);
  if not found then raise exception 'Este abono ya no se puede cancelar'; end if;
end $$;

-- Una deuda solo se puede borrar mientras la otra persona no la haya aceptado.
create function public.delete_debt(p_debt uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from debts where id = p_debt and creator_id = auth.uid()
    and (debtor_id is null or creditor_id is null);
  if not found then raise exception 'Esta deuda ya no se puede borrar'; end if;
end $$;

revoke execute on function
  public.my_data(), public.create_debt(text,bigint,boolean,text), public.preview_invite(text),
  public.join_debt(text,text), public.add_payment(uuid,bigint,text,date),
  public.respond_payment(uuid,boolean), public.cancel_payment(uuid), public.delete_debt(uuid)
from public, anon;
grant execute on function
  public.my_data(), public.create_debt(text,bigint,boolean,text), public.preview_invite(text),
  public.join_debt(text,text), public.add_payment(uuid,bigint,text,date),
  public.respond_payment(uuid,boolean), public.cancel_payment(uuid), public.delete_debt(uuid)
to authenticated;
