-- 名前の決まりに3つ足す：回数の上限、アプリの住所とぶつかる ID、整える前に長さを見る。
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
-- 入っている人がいない時（管理画面などの管理の道）は数えない。
create function private.take_turn(act text, max_hits integer, per interval)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  n integer;
begin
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
      'about', 'account', 'accounts', 'api', 'app', 'assets', 'auth', 'blog', 'book', 'books',
      'callback', 'contact', 'dashboard', 'edit', 'explore', 'faq', 'favicon', 'help', 'home',
      'inbox', 'index', 'info', 'legal', 'library', 'login', 'logout', 'mail', 'messages', 'name',
      'new', 'news', 'notifications', 'null', 'password', 'policy', 'privacy', 'profile',
      'profiles', 'public', 'register', 'root', 'search', 'security', 'settings', 'shelf', 'shop',
      'signin', 'signup', 'sitemap', 'static', 'stats', 'status', 'store', 'system', 'terms',
      'timeline', 'undefined', 'user', 'users', 'www'
    ]) then 'handle_system'
  end
$$;

-- ── 書き込む前の決まり（長さを先に見る、回数を数える） ─────────────────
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

  perform private.take_turn('save', 20, interval '1 hour');

  new.nickname := private.clean_nickname(new.nickname);
  new.handle := lower(normalize(coalesce(new.handle, ''), NFKC));

  problem := coalesce(private.nickname_problem(new.nickname), private.handle_problem(new.handle));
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
create or replace function public.check_name(nickname text, handle text)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
begin
  perform private.take_turn('check', 60, interval '10 minutes');
  return jsonb_build_object(
    'nickname', private.nickname_problem(private.clean_nickname(left(nickname, 200))),
    'handle', coalesce(
      private.handle_problem(lower(normalize(left(coalesce(handle, ''), 200), NFKC))),
      case when private.handle_taken(left(handle, 200)) then 'handle_taken' end
    )
  );
end
$$;

-- ── サイコロの ID：候補をまとめて1回で聞く ────────────────────
-- 候補（10個まで）のうち、使えて空いている最初の ID を返す。無ければ null。1回と数える。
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
  perform private.take_turn('check', 60, interval '10 minutes');
  if candidates is null or cardinality(candidates) > 10 then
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

-- ── だれが呼べるか ──────────────────────────────────
revoke all on function
  private.take_turn(text, integer, interval),
  private.handle_problem(text),
  private.profiles_before_write(),
  public.check_name(text, text),
  public.first_free_handle(text[])
from public, anon, authenticated;

grant execute on function
  private.take_turn(text, integer, interval),
  private.handle_problem(text),
  public.check_name(text, text),
  public.first_free_handle(text[])
to authenticated;
