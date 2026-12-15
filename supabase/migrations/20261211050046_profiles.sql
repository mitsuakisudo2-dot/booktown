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
        U&'[!0001-!001F!007F-!009F!00AD!034F!0600-!0605!061C!06DD!070F!0890-!0891!08E2!115F-!1160!17B4-!17B5!180B-!180F!200B-!200C!200E-!200F!2028-!202E!2060-!206F!2800!3164!FEFF!FFA0!FFF9-!FFFB!+0110BD!+0110CD!+013430-!+01343F!+01BCA0-!+01BCA3!+01D173-!+01D17A!+0E0000-!+0E007F]' UESCAPE '!',
        '', 'g'),
      NFC),
    U&'^[!0020!00A0!1680!2000-!200A!202F!205F!3000]+|[!0020!00A0!1680!2000-!200A!202F!205F!3000]+$' UESCAPE '!',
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
              lower(translate(normalize(coalesce(t, ''), NFKC), U&'!0410!0412!0415!041A!041C!041D!041E!0420!0421!0422!0423!0425!0406!0408!0405!0430!0432!0435!043A!043C!043D!043E!0440!0441!0442!0443!0445!0456!0458!0455!0501!051B!051D!043F!0391!0392!0395!0396!0397!0399!039A!039C!039D!039F!03A1!03A4!03A5!03A7!03B1!03B2!03B5!03B7!03B9!03BA!03BD!03BF!03C1!03C4!03C5!03C7!03C9!13A0!13A1!13A2!13A3!13A5!13A9!13AA!13AB!13AC!13B3!13B7!13BB!13C0!13C2!13C3!13DA!13DF!13E6!13DE!13E2!13D9!13F4!13D4|!!$@!20AC' UESCAPE '!', 'abekmhopctyxijsabekmhopctyxijsdqwnabezhikmnoptyxabenikvoptuxwdrtoiyajewmhghzscklpvbwiisae')),
              U&'!30A1!30A2!30A3!30A4!30A5!30A6!30A7!30A8!30A9!30AA!30AB!30AC!30AD!30AE!30AF!30B0!30B1!30B2!30B3!30B4!30B5!30B6!30B7!30B8!30B9!30BA!30BB!30BC!30BD!30BE!30BF!30C0!30C1!30C2!30C3!30C4!30C5!30C6!30C7!30C8!30C9!30CA!30CB!30CC!30CD!30CE!30CF!30D0!30D1!30D2!30D3!30D4!30D5!30D6!30D7!30D8!30D9!30DA!30DB!30DC!30DD!30DE!30DF!30E0!30E1!30E2!30E3!30E4!30E5!30E6!30E7!30E8!30E9!30EA!30EB!30EC!30ED!30EE!30EF!30F0!30F1!30F2!30F3!30F4!30F5!30F6' UESCAPE '!', U&'!3041!3042!3043!3044!3045!3046!3047!3048!3049!304A!304B!304C!304D!304E!304F!3050!3051!3052!3053!3054!3055!3056!3057!3058!3059!305A!305B!305C!305D!305E!305F!3060!3061!3062!3063!3064!3065!3066!3067!3068!3069!306A!306B!306C!306D!306E!306F!3070!3071!3072!3073!3074!3075!3076!3077!3078!3079!307A!307B!307C!307D!307E!307F!3080!3081!3082!3083!3084!3085!3086!3087!3088!3089!308A!308B!308C!308D!308E!308F!3090!3091!3092!3093!3094!3095!3096' UESCAPE '!'),
            U&'[^a-z0-9!3041-!3096!4E00-!9FFF!3400-!4DBF!+020000-!+03134F]' UESCAPE '!', '', 'g'),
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
    when regexp_replace(coalesce(t, ''), U&'[!0020!00A0!1680!2000-!200A!202F!205F!3000!200D!FE00-!FE0F!+0E0100-!+0E01EF!0300-!036F!20D0-!20FF]' UESCAPE '!', '', 'g') = '' then 'nickname_empty'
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
