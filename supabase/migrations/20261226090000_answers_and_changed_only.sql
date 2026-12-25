-- 確かめ・サイコロ・保存の答え方の直し。決まりの正本は docs/機能/ログインと名前.md。
-- 1. 答えは返事の頭（X-Answer）にだけ載せ、本体は空にする。回数の数が、頼み方に左右されないように
-- 2. 変えない欄は null で受け、今の値のまま残す（古い画面からの保存で、前の値に戻らないように）
-- 3. 初めて作る画面からの保存で、もう別の名前があれば already_made と答える（黙って捨てないように）

-- ── 答えを載せる ─────────────────────────────────────
create function private.answer(v jsonb)
returns void
language sql
volatile
set search_path = ''
as $$
  select set_config('response.headers', jsonb_build_array(jsonb_build_object('X-Answer', coalesce(v, 'null')::text))::text, true)
$$;

-- 届いた名前が、今の名前と同じか（保存の時と同じようにそろえてから見る）
create function private.is_current_name(uid uuid, nickname text, handle text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.user_id = is_current_name.uid
      and p.nickname = private.clean_nickname(left(is_current_name.nickname, 200))
      and p.handle = lower(normalize(left(is_current_name.handle, 200), NFKC))
  )
$$;

revoke all on function private.answer(jsonb) from public, anon;
grant execute on function private.answer(jsonb) to authenticated;
revoke all on function private.is_current_name(uuid, text, text) from public, anon, authenticated;

-- 返す形を変えるので、作り直す
drop function public.check_name(text, text);
drop function public.first_free_handle(text[]);
drop function public.save_name(text, text, boolean);

-- ── 打っている途中の確かめ ────────────────────────────────
create function public.check_name(nickname text, handle text)
returns void
language plpgsql
volatile
set search_path = ''
as $$
declare
  n text := private.clean_nickname(left(nickname, 200));
  h text := lower(normalize(left(handle, 200), NFKC));
  my_nickname text;
  my_handle text;
begin
  perform private.take_turn('check');
  select p.nickname, p.handle into my_nickname, my_handle
  from public.profiles p
  where p.user_id = (select auth.uid());
  perform private.answer(jsonb_build_object(
    'nickname', case when check_name.nickname is null or n = my_nickname then null else private.nickname_problem(n) end,
    'handle', case when check_name.handle is null or h = my_handle then null else coalesce(
      private.handle_problem(h),
      case when private.handle_taken(h) then 'handle_taken' end
    ) end
  ));
end
$$;

-- ── サイコロの ID ────────────────────────────────────
create function public.first_free_handle(candidates text[])
returns void
language plpgsql
volatile
set search_path = ''
as $$
declare
  c text;
  h text;
begin
  perform private.take_turn('roll');
  perform private.answer(null);
  if candidates is null or cardinality(candidates) > 8 then
    return;
  end if;
  foreach c in array candidates loop
    h := lower(normalize(left(coalesce(c, ''), 200), NFKC));
    if private.handle_problem(h) is null and not private.handle_taken(h) then
      perform private.answer(to_jsonb(h));
      return;
    end if;
  end loop;
end
$$;

-- ── 名前を保存する ───────────────────────────────────
-- first は、初めて作る画面からの保存か。もう名前があれば書き換えない。
create function public.save_name(nickname text, handle text, first boolean default false)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  cname text;
  msg text;
  problem text;
begin
  if uid is null then
    raise exception using errcode = '42501', message = 'signed_out';
  end if;
  -- 同じ人の保存は、ここで1つずつの順番になる（数の行をつかむため）
  perform private.take_turn('save');
  if save_name.first and exists (select 1 from public.profiles p where p.user_id = uid) then
    -- 同じ名前なら、前の保存の返事だけが届かなかったやり直しなので、できた事にする
    if not private.is_current_name(uid, save_name.nickname, save_name.handle) then
      problem := 'already_made';
    end if;
  else
    begin
      update public.profiles p
        set nickname = coalesce(save_name.nickname, p.nickname), handle = coalesce(save_name.handle, p.handle)
        where p.user_id = uid;
      if not found then
        insert into public.profiles (user_id, nickname, handle)
        values (uid, save_name.nickname, save_name.handle);
      end if;
    exception
      when unique_violation then
        get stacked diagnostics cname = constraint_name;
        if cname = 'profiles_handle_key' then
          problem := 'handle_taken';
        else
          raise;
        end if;
      when check_violation then
        get stacked diagnostics msg = message_text;
        if msg ~ '^(nickname|handle)_[a-z]+$' then
          problem := msg;
        else
          raise;
        end if;
    end;
  end if;
  perform private.answer(jsonb_build_object('problem', problem));
end
$$;

revoke all on function public.check_name(text, text) from public, anon;
revoke all on function public.first_free_handle(text[]) from public, anon;
revoke all on function public.save_name(text, text, boolean) from public, anon;
grant execute on function public.check_name(text, text) to authenticated;
grant execute on function public.first_free_handle(text[]) to authenticated;
grant execute on function public.save_name(text, text, boolean) to authenticated;
