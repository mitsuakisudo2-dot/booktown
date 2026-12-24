-- 呼び名を整える時に外す「見えない字」の一覧をそろえる。
-- 画面の側（lib/names/rules.ts の INVISIBLE）と同じ並び。関数の許しは前のまま。

-- 呼び名を整える：見えない字と、字の向きを変える字を外し、前後の空白を取る。
-- 絵文字をつなぐ字（ZWJ）と、漢字・絵文字の形を選ぶ字は残す。
create or replace function private.clean_nickname(t text)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(
    normalize(
      regexp_replace(
        coalesce(t, ''),
        U&'[!0001-!001F!007F-!009F!00AD!034F!0600-!0605!061C!06DD!070F!0890-!0891!08E2!115F-!1160!17B4-!17B5!180B-!180F!200B-!200C!200E-!200F!2028-!202E!2060-!206F!2800!3164!FEFF!FFA0!FFF0-!FFFC!+0110BD!+0110CD!+013430-!+01343F!+013441-!+013442!+016FE4!+01BCA0-!+01BCA3!+01D159!+01D173-!+01D17A!+0E0000-!+0E00FF!+0E01F0-!+0E0FFF]' UESCAPE '!',
        '', 'g'),
      NFC),
    U&'^[!0020!00A0!1680!2000-!200A!202F!205F!3000]+|[!0020!00A0!1680!2000-!200A!202F!205F!3000]+$' UESCAPE '!',
    '', 'g')
$$;
