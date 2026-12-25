-- 運営に見える呼び名の見分けに、漢字とかなを混ぜた書き方を足す。
-- 決まりの正本は docs/機能/ログインと名前.md。

-- 前と同じ関数の、最後の言葉の並びだけを変えた。「運営」と「公式」は、漢字とかなを混ぜた物も、
-- かなだけの物も同じ言葉と見る。admin はかなの書き方も見る。
-- 読み違えようのない、ほかの言葉の一部になる時は通す（右の説明のとおり）。
create or replace function private.nickname_looks_official(t text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select exists (
    select 1
    from (select private.fold_name(t) as f) folded,
    lateral (select translate(f, U&'!!$@|!00A1!00A2!00A5!00D7!05C0!0964!104A!166D!166E!2014!20A1!20A9!20AB!20AC!20AD!20AE!212E!21BF!2205!2223!2228!222A!2296!229D!22A4!22C1!22C3!22FF!2300!2361!2365!236C!2373!2374!2376!2378!237A!23FD!2502!2503!2573!27D9!292B!292C!29E2!2A2F!2A30!A8CE!AA5D!+01017E!+01018E!+010196!+010197!+011047!+0110C0!+011141!+0111C5!+01144B!+0115C5!+011641!+011C41!+01D100!+01D134!+01D207!+01D20C!+01D20D!+01D213!+01D216!+01D21A!+01D22A!+01F708!+01F714!+01F74C!+01F768!4E28!4E36!4E3F!4E85' UESCAPE '!', '') as bare) stripped,
    lateral (values
      (f),
      (bare),
      (regexp_replace(bare, U&'[^!3041-!3096!30A1-!30FA!4E00-!9FFF!3400-!4DBF!+020000-!+03134F]' UESCAPE '!', '', 'g'))
    ) as forms (form)
    where private.canon(form)
      ~ ('(book|[ぶぷふ][つし][くぐ])(town|た[うわ][んそ])'
        || '|運[営宮]|連営'
        || '|(?<![らただ])うん(営(?!業)|[えゑ][いゐ])' -- 「タウン営業部」「ブラウンエイト」は通す
        || '|(?<![幸強開悪不武金命天])運[えゑ][いゐ]' -- 「強運エイト」「幸運えいこ」は通す
        || '|公式|公しき|こう式'
        || '|こうしき(?!ん|てにす|やきゆう|野球)' -- 「りょこうしきん」「こうしきテニス」は通す
        || '|admin|あどみん|officiai|おふいしやる|staff|すたつふ')
  )
$$;
