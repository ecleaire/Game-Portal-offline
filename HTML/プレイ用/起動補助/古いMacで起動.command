#!/bin/bash
cd -- "$(dirname -- "$0")" || exit 1
html="../GAME-PORTAL-PLAY.html"
helper="./_runtime/GAME-PORTAL-MOJAVE"
result=1
if [ ! -f "$html" ] || [ ! -r "$html" ]; then
  printf "HTMLを読み込めません: %s\n" "$html" >&2
elif [ ! -f "$helper" ] || [ ! -x "$helper" ]; then
  printf "起動補助を実行できません: %s\n" "$helper" >&2
else
  "$helper" --html "$html"
  result=$?
  [ "$result" -eq 0 ] && exit 0
fi
printf "ZIP全体をMacで展開し、元のフォルダー構成で開いてください。\n" >&2
if [ -t 0 ]; then
  printf "Enterで閉じます。\n" >&2
  IFS= read -r reply
fi
exit "$result"
