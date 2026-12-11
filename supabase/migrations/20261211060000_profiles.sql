-- 名前の1行（呼び名と ID）。読むのも書き換えるのも本人だけ。
-- 決まりの正本は docs/機能/ログインと名前.md。

-- ── 中で使う関数を置く場所（API からは届かない） ──────────────────
create schema if not exists private;
revoke all on schema private from public;
-- 本人が書き込む時に、下の決まりの関数を呼べるようにする
grant usage on schema private to authenticated;

-- 呼び名を整える：見えない字と、字の向きを変える字を外し、前後の空白を取る。
-- 絵文字をつなぐ字（ZWJ）と、漢字・絵文字の形を選ぶ字は残す。
create function private.clean_nickname(t text)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(
    normalize(
      regexp_replace(
        coalesce(t, ''),
        '[\u0001-\u001F\u007F-\u009F\u00AD\u034F\u0600-\u0605\u061C\u06DD\u070F\u0890-\u0891\u08E2\u115F-\u1160\u17B4-\u17B5\u180B-\u180F\u200B-\u200C\u200E-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFEFF\uFFA0\uFFF9-\uFFFB\U000110BD\U000110CD\U00013430-\U0001343F\U0001BCA0-\U0001BCA3\U0001D173-\U0001D17A\U000E0000-\U000E007F]',
        '', 'g'),
      NFC),
    '^[\u0020\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]+|[\u0020\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]+$',
    '', 'g')
$$;

-- 運営の言葉に似せた名前を見つけるためだけに、字をそろえる（保存する字は変えない）。
-- 全角を半角に、よその字で英字に見える物を英字に、大文字を小文字に、カタカナをひらがなにし、
-- 英小文字・数字・ひらがな・漢字のほかは外す（記号や長音を挟んでも同じに見えるように）。
-- 最後に、数字や形の似た字（0→o、1→i など）をそろえる。
create function private.canon(t text)
returns text
language sql
immutable
set search_path = ''
as $$
  select replace(
    regexp_replace(
      regexp_replace(
        translate(
          regexp_replace(
            translate(
              lower(translate(normalize(coalesce(t, ''), NFKC), 'АВЕКМНОРСТУХІЈЅавекмнорстухіјѕԁԛԝпΑΒΕΖΗΙΚΜΝΟΡΤΥΧαβεηικνορτυχωᎠᎡᎢᎣᎥᎩᎪᎫᎬᎳᎷᎻᏀᏂᏃᏚᏟᏦᏞᏢᏙᏴᏔ|!$@€', 'abekmhopctyxijsabekmhopctyxijsdqwnabezhikmnoptyxabenikvoptuxwdrtoiyajewmhghzscklpvbwiisae')),
              'ァアィイゥウェエォオカガキギクグケゲコゴサザシジスズセゼソゾタダチヂッツヅテデトドナニヌネノハバパヒビピフブプヘベペホボポマミムメモャヤュユョヨラリルレロヮワヰヱヲンヴヵヶ', 'ぁあぃいぅうぇえぉおかがきぎくぐけげこごさざしじすずせぜそぞただちぢっつづてでとどなにぬねのはばぱひびぴふぶぷへべぺほぼぽまみむめもゃやゅゆょよらりるれろゎわゐゑをんゔゕゖ'),
            '[^a-z0-9ぁ-ゖ一-鿿㐀-䶿𠀀-𱍏]', '', 'g'),
          '0134578l', 'oieastbi'),
        'rn', 'm', 'g'),
      'vv', 'w', 'g'),
    'badminton', '')
$$;

-- 運営に見える呼び名か（officiai は official をそろえた形）
create function private.nickname_looks_official(t text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select private.canon(t)
    ~ '(book|ぶっく)(town|たうん)|運営|公式|うんえい|admin|officiai|おふぃしゃる|staff|すたっふ'
$$;

-- 運営に見える ID か。下線を外してから含むかを見る。
-- unei（運営）だけは短く、ほかの言葉にまぎれるので、頭か下線の後にある時だけ断る。
create function private.handle_looks_official(h text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select private.canon(h) ~ '(booktown|admin|officiai|staff|support|moderator|koushiki|kousiki|kosiki|unnei|^unei)'
      or translate(coalesce(h, ''), '0134578l', 'oieastbi') ~ '(^|_)unei'
$$;

-- 呼び名の問題（無ければ null）。t は整えた後の呼び名。
create function private.nickname_problem(t text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when regexp_replace(coalesce(t, ''), '[\u0020\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000\u200D\uFE00-\uFE0F\U000E0100-\U000E01EF\u0300-\u036F\u20D0-\u20FF]', '', 'g') = '' then 'nickname_empty'
    when char_length(t) > 20 then 'nickname_long'
    when private.nickname_looks_official(t) then 'nickname_reserved'
  end
$$;

-- ID の問題（無ければ null）。h は小文字にした後の ID。
create function private.handle_problem(h text)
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
  end
$$;

-- ── 表 ─────────────────────────────────────────────
create table public.profiles (
  user_id    uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  nickname   text not null,
  handle     text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- ID は1人に1つ（同時に同じ ID を取りに来ても、片方だけが入る）
  constraint profiles_handle_key unique (handle),
  constraint profiles_handle_format check (handle ~ '^[a-z0-9_]{3,20}$'),
  constraint profiles_nickname_length check (char_length(nickname) between 1 and 20)
);

-- 書き込む前に整え、決まりに合わない物を断る。だれの行か・作った日は変えさせない。
create function private.profiles_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  problem text;
begin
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

create trigger profiles_before_write
  before insert or update on public.profiles
  for each row execute function private.profiles_before_write();

-- ── だれが何をできるか ─────────────────────────────────
alter table public.profiles enable row level security;

create policy profiles_select_own on public.profiles
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy profiles_insert_own on public.profiles
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy profiles_update_own on public.profiles
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- 消す決まりは作らない（消えるのは、ログインの名簿から人を消した時だけ）

-- 既定で付く許しを全部外してから、要る物だけを足す。
-- 作る・直すで書けるのは呼び名と ID だけ（だれの行かは、入っている人で決まる）。
revoke all on table public.profiles from public, anon, authenticated;
grant select on table public.profiles to authenticated;
grant insert (nickname, handle) on table public.profiles to authenticated;
grant update (nickname, handle) on table public.profiles to authenticated;

-- ── ID が使われているか ────────────────────────────────
-- 分かるのは「使われているか」だけ。自分の今の ID は「使われていない」と数える。
create function private.handle_taken(h text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.handle = lower(normalize(coalesce(h, ''), NFKC))
      and p.user_id is distinct from (select auth.uid())
  )
$$;

-- 名前を作る画面から、打っている途中に呼ぶ。問題の名前だけを返す（無ければ null）。
create function public.check_name(nickname text, handle text)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'nickname', private.nickname_problem(private.clean_nickname(left(nickname, 200))),
    'handle', coalesce(
      private.handle_problem(lower(normalize(left(coalesce(handle, ''), 200), NFKC))),
      case when private.handle_taken(left(handle, 200)) then 'handle_taken' end
    )
  )
$$;

revoke all on function
  private.clean_nickname(text),
  private.canon(text),
  private.nickname_looks_official(text),
  private.handle_looks_official(text),
  private.nickname_problem(text),
  private.handle_problem(text),
  private.handle_taken(text),
  private.profiles_before_write(),
  public.check_name(text, text)
from public, anon, authenticated;

grant execute on function
  private.clean_nickname(text),
  private.canon(text),
  private.nickname_looks_official(text),
  private.handle_looks_official(text),
  private.nickname_problem(text),
  private.handle_problem(text),
  private.handle_taken(text),
  public.check_name(text, text)
to authenticated;
