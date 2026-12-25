-- 名前の決まりの直し：初めて作る画面からの保存と、下線で分けた運営の ID。
-- 決まりの正本は docs/機能/ログインと名前.md。

-- ── 運営に見える ID か ──────────────────────────────────
-- 前と同じ決まりに、言葉の途中に下線を挟んだ unei（x_un_ei など）を足した。
-- ほかの言葉の一部（neko_une_ito など）を断らないよう、足した分は、後ろが下線か数字か終わりの時だけ断る。
create or replace function private.handle_looks_official(h text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select private.canon(h) ~ '(booktown|admin|officiai|staff|support|moderator|koushiki|kousiki|kosiki|unnei|^unei)'
      or translate(coalesce(h, ''), '0134578l', 'oieastbi') ~ '(^|_)unei'
      or translate(regexp_replace(coalesce(h, ''), '_*[0-9]+$', ''), '0134578l', 'oieastbi') ~ '(^|_)u_*n_*e_*i(_|$)'
$$;

-- ── 名前を保存する ───────────────────────────────────
-- 前と同じ関数に first（初めて作る画面からの保存か）を足した。first の時に、もう名前があれば書き換えない
-- （名前を作る画面を2枚開いた時に、後の画面が、先に作った名前を黙って書き換えないように）。
drop function public.save_name(text, text);

create function public.save_name(nickname text, handle text, first boolean default false)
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
  -- 同じ人の保存は、ここで1つずつの順番になる（数の行をつかむため）
  perform private.take_turn('save');
  if save_name.first and exists (select 1 from public.profiles p where p.user_id = uid) then
    return jsonb_build_object('problem', null);
  end if;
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

revoke all on function public.save_name(text, text, boolean) from public, anon, authenticated;
grant execute on function public.save_name(text, text, boolean) to authenticated;
