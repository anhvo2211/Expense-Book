-- Monthly budgets: a limit on my spending each month, either in total
-- (category_id NULL) or for one of my expense categories. Spending against a
-- budget is derived from expense_splits (my share), never stored.

create table public.budgets (
  budget_id   bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles(user_id) on delete cascade,
  category_id bigint references public.categories(category_id) on delete cascade,  -- NULL = all spending
  amount      numeric(12,2) not null check (amount > 0),   -- per month, in the user's home currency
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique nulls not distinct (user_id, category_id)          -- one total budget, one per category
);
create index budgets_category_id_idx on public.budgets (category_id);

alter table public.budgets enable row level security;

create policy "owners read budgets" on public.budgets
  for select to authenticated using (user_id = (select auth.uid()));

grant select on public.budgets to authenticated;
revoke all on public.budgets from anon;

create trigger budgets_touch before update on public.budgets
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- set_budget: create or change my monthly budget for a category (or, with no
-- category, for all spending). Returns the budget id.
-- ---------------------------------------------------------------------------
create function public.set_budget(p_amount numeric, p_category_id bigint default null)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_uid();
  v_id  bigint;
begin
  perform private.assert_money(p_amount, 'budget');
  if p_category_id is not null and not exists (
       select 1 from public.categories c
       where c.category_id = p_category_id and c.user_id = v_uid and c.kind = 'expense') then
    raise exception 'category % not found', p_category_id using errcode = '22023';
  end if;

  insert into public.budgets (user_id, category_id, amount)
  values (v_uid, p_category_id, p_amount)
  on conflict (user_id, category_id) do update set amount = excluded.amount
  returning budget_id into v_id;
  return v_id;
end $$;

create function public.delete_budget(p_budget_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_uid();
begin
  delete from public.budgets where budget_id = p_budget_id and user_id = v_uid;
  if not found then
    raise exception 'budget % not found', p_budget_id using errcode = '22023';
  end if;
end $$;

revoke execute on function public.set_budget(numeric, bigint), public.delete_budget(bigint) from public, anon;
grant execute on function public.set_budget(numeric, bigint), public.delete_budget(bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- get_budget_progress: each of my budgets with what I have spent against it
-- in the month p_month is in (my share, home currency). The total budget
-- comes first, then categories by name. pct_used is spent / budget * 100.
-- ---------------------------------------------------------------------------
create function public.get_budget_progress(p_month date)
returns table (
  budget_id   bigint,
  category_id bigint,
  name        text,
  budget      numeric,
  spent       numeric,
  remaining   numeric,   -- negative when over budget
  pct_used    numeric
)
language sql stable security invoker set search_path = '' as $$
  with spent as (
    select e.category_id, sum(e.my_share) as amount
    from public.v_my_expenses e
    where e.occurred_on >= date_trunc('month', p_month)::date
      and e.occurred_on <  (date_trunc('month', p_month) + interval '1 month')::date
      and e.currency = (select home_currency from public.profiles where user_id = (select auth.uid()))
    group by e.category_id
  )
  select b.budget_id,
         b.category_id,
         coalesce(c.name, 'All spending'),
         b.amount,
         s.spent::numeric(12,2),
         (b.amount - s.spent)::numeric(12,2),
         round(s.spent * 100 / b.amount, 1)
  from public.budgets b
  left join public.categories c on c.category_id = b.category_id
  cross join lateral (
    select coalesce(case when b.category_id is null then (select sum(amount) from spent)
                         else (select amount from spent where spent.category_id = b.category_id) end, 0) as spent
  ) s
  where b.user_id = (select auth.uid())
  order by b.category_id is not null, c.name;
$$;
revoke execute on function public.get_budget_progress(date) from public, anon;
grant execute on function public.get_budget_progress(date) to authenticated;
