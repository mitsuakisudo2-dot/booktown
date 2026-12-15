-- 名前の決まりに足す：回数の上限、アプリの住所とぶつかる ID、整える前に長さを見る、
-- 名前の表に書くのは保存の関数からだけにする。
-- 決まりの正本は docs/機能/ログインと名前.md。

-- ── 回数の上限 ─────────────────────────────────────
-- 人ごと・操作ごとに、決まった時間の中で何回したかを数える（API からは届かない場所に置く）。
create table private.rate_counts (
  user_id      uuid not null references auth.users (id) on delete cascade,
  action       text not null,
  window_start timestamptz not null,
  hits         integer not null,
  primary key (user_id, action)
);
alter table private.rate_counts enable row level security;
revoke all on table private.rate_counts from public, anon, authenticated;

-- 1回数える。上限を超えたら断る（PT429 は、API の返事を 429「回数が多すぎます」にする印）。
-- 上限と時間の長さは、操作ごとにここで決める（呼ぶ側では変えられない）。
-- 入っている人がいない時（管理画面などの管理の道）は数えない。
create function private.take_turn(act text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  max_hits integer;
  per interval;
  n integer;
begin
  case act
    -- 打っている途中の確かめ
    when 'check' then max_hits := 200; per := interval '10 minutes';
    -- サイコロの ID
    when 'roll' then max_hits := 30; per := interval '10 minutes';
    -- 名前を作る・変える（断られた保存も数える）
    when 'save' then max_hits := 10; per := interval '10 minutes';
    else raise exception using errcode = '22023', message = 'unknown_action';
  end case;
  if uid is null then
    return;
  end if;
  insert into private.rate_counts as r (user_id, action, window_start, hits)
  values (uid, act, now(), 1)
  on conflict (user_id, action) do update
    set window_start = case when r.window_start <= now() - per then now() else r.window_start end,
        hits         = case when r.window_start <= now() - per then 1 else r.hits + 1 end
  returning hits into n;
  if n > max_hits then
    raise sqlstate 'PT429' using message = 'too_many';
  end if;
end
$$;

-- ── アプリの住所とぶつかる ID ────────────────────────────
-- ID はあとで人のページの住所に使うので、アプリの住所に使う言葉と同じ ID は取れなくする。
create or replace function private.handle_problem(h text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when coalesce(h, '') !~ '^[a-z0-9_]*$' then 'handle_chars'
    when char_length(coalesce(h, '')) < 3 then 'handle_short'
    when char_length(h) > 20 then 'handle_long'
    when private.handle_looks_official(h) then 'handle_reserved'
    when h = any (array[
      '_next', '_vercel', 'about', 'account', 'accounts', 'api', 'app', 'assets', 'auth', 'blog',
      'book', 'books', 'callback', 'contact', 'dashboard', 'edit', 'explore', 'faq', 'favicon',
      'fonts', 'help', 'home', 'icon', 'inbox', 'index', 'info', 'legal', 'library', 'login',
      'logout', 'mail', 'manifest', 'messages', 'name', 'new', 'news', 'notifications', 'null',
      'password', 'policy', 'privacy', 'profile', 'profiles', 'public', 'register', 'robots',
      'root', 'search', 'security', 'settings', 'shelf', 'shop', 'signin', 'signup', 'sitemap',
      'static', 'stats', 'status', 'store', 'system', 'terms', 'timeline', 'undefined', 'user',
      'users', 'www'
    ]) then 'handle_system'
  end
$$;

-- ── 書き込む前の決まり（長さを先に見る、直す時は変えた欄だけを見る） ─────────
create or replace function private.profiles_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  problem text;
begin
  -- とても長い字は、整える（重い）処理の前に断る
  if char_length(coalesce(new.nickname, '')) > 200 then
    raise exception using errcode = '23514', message = 'nickname_long';
  end if;
  if char_length(coalesce(new.handle, '')) > 200 then
    raise exception using errcode = '23514', message = 'handle_long';
  end if;

  new.nickname := private.clean_nickname(new.nickname);
  new.handle := lower(normalize(coalesce(new.handle, ''), NFKC));

  -- 直す時は、変えた欄だけを確かめる。前からの名前が、あとで足した決まりに当たっても、
  -- もう片方の欄は変えられるように（字の種類と長さは、表の決まりがいつも見る）
  if tg_op = 'INSERT' or new.nickname is distinct from old.nickname then
    problem := private.nickname_problem(new.nickname);
  end if;
  if problem is null and (tg_op = 'INSERT' or new.handle is distinct from old.handle) then
    problem := private.handle_problem(new.handle);
  end if;
  if problem is not null then
    raise exception using errcode = '23514', message = problem;
  end if;

  if tg_op = 'UPDATE' then
    new.user_id := old.user_id;
    new.created_at := old.created_at;
  else
    new.created_at := now();
  end if;
  new.updated_at := now();
  return new;
end
$$;

-- ── 打っている途中の確かめ（数える） ──────────────────────────
-- 前と同じ答えに、回数の上限を足した。数えるので volatile にする。
-- 自分の今の呼び名と ID は、問題にしない（あとで足した決まりに当たっても、変えずに残せる）。
create or replace function public.check_name(nickname text, handle text)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  n text := private.clean_nickname(left(nickname, 200));
  h text := lower(normalize(left(coalesce(handle, ''), 200), NFKC));
  my_nickname text;
  my_handle text;
begin
  perform private.take_turn('check');
  select p.nickname, p.handle into my_nickname, my_handle
  from public.profiles p
  where p.user_id = (select auth.uid());
  return jsonb_build_object(
    'nickname', case when n = my_nickname then null else private.nickname_problem(n) end,
    'handle', case when h = my_handle then null else coalesce(
      private.handle_problem(h),
      case when private.handle_taken(h) then 'handle_taken' end
    ) end
  );
end
$$;

-- ── サイコロの ID：候補をまとめて1回で聞く ────────────────────
-- 候補（8個まで）のうち、使えて空いている最初の ID を返す。無ければ null。1回と数える。
create function public.first_free_handle(candidates text[])
returns text
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  c text;
  h text;
begin
  perform private.take_turn('roll');
  if candidates is null or cardinality(candidates) > 8 then
    return null;
  end if;
  foreach c in array candidates loop
    h := lower(normalize(left(coalesce(c, ''), 200), NFKC));
    if private.handle_problem(h) is null and not private.handle_taken(h) then
      return h;
    end if;
  end loop;
  return null;
end
$$;

-- ── 名前を保存する（初めてなら作り、あれば直す） ─────────────────
-- 名前の表に書けるのはここからだけ。先に1回数えてから書くので、断られた保存も数に入る
-- （保存を使って、ID が使われているかを数の上限なしに調べられないように）。
-- 問題があれば {"problem": 問題の名前}、保存できたら {"problem": null} を返す。
create function public.save_name(nickname text, handle text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  cname text;
  msg text;
begin
  if uid is null then
    raise exception using errcode = '42501', message = 'signed_out';
  end if;
  perform private.take_turn('save');
  begin
    update public.profiles p
      set nickname = save_name.nickname, handle = save_name.handle
      where p.user_id = uid;
    if not found then
      insert into public.profiles (user_id, nickname, handle)
      values (uid, save_name.nickname, save_name.handle);
    end if;
  exception
    when unique_violation then
      get stacked diagnostics cname = constraint_name;
      if cname = 'profiles_handle_key' then
        return jsonb_build_object('problem', 'handle_taken');
      end if;
      -- 同じ人がほかの画面で、先に作り終えていた（そちらの名前を残す）
      if cname = 'profiles_pkey' then
        return jsonb_build_object('problem', null);
      end if;
      raise;
    when check_violation then
      get stacked diagnostics msg = message_text;
      if msg ~ '^(nickname|handle)_[a-z]+$' then
        return jsonb_build_object('problem', msg);
      end if;
      raise;
  end;
  return jsonb_build_object('problem', null);
end
$$;

-- ── だれが何をできるか ────────────────────────────────
-- 名前の表に直に書く許しを外す（書くのは save_name から）。読むのは前のまま本人だけ。
-- 直に書く時の決まりも消す（許しを戻した時に、黙って書けるようにならないように）。
revoke insert, update on table public.profiles from authenticated;
drop policy profiles_insert_own on public.profiles;
drop policy profiles_update_own on public.profiles;

revoke all on function
  private.take_turn(text),
  private.handle_problem(text),
  private.profiles_before_write(),
  public.check_name(text, text),
  public.first_free_handle(text[]),
  public.save_name(text, text)
from public, anon, authenticated;

grant execute on function
  private.take_turn(text),
  private.handle_problem(text),
  public.check_name(text, text),
  public.first_free_handle(text[]),
  public.save_name(text, text)
to authenticated;
