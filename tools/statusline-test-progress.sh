# --- test progress, version 1 -------------------------------------------------
# Paste into your own Claude Code status line script, above its final echo, and add
# ${test_progress} to that echo (it needs `echo -e` or `printf '%b'`). Needs jq.
# Shows every test suite now running on this machine, from any project whose runner writes
# /tmp/test-progress-<uid>/<pid>.json. Prints nothing when none is running.
# Original and setup: tools/statusline-test-progress.sh and CONTRIBUTING.md in worca-org/worca.
test_progress=""
for tp_file in "${WORCA_TEST_PROGRESS_DIR:-/tmp/test-progress-$UID}"/*.json; do
    [ -f "$tp_file" ] || continue
    tp_line=$(jq -r '
      def commas: floor | tostring | [while(length > 0; .[:-3]) | .[-3:]] | reverse | join(",");
      select((now * 1000 - .updatedAt) < 120000)
      | (.pid | floor | tostring) + " " +
        if .v != 1 then "\\033[33mtests: update the status line snippet\\033[0m"
        else ([.percent, 100] | min | floor) as $p | (($p / 10) | floor) as $n
        | "\\033[36m" + (.label | gsub("[^A-Za-z0-9._-]"; "")) + " tests \($p)% "
          + ([range(10) | if . < $n then "▓" else "░" end] | add) + "\\033[0m"
          + (if .total then " \(.done | commas)/~\(.total | commas)" elif .done > 0 then " \(.done | commas)" else "" end)
          + (if .failed > 0 then " \\033[31m\(.failed | commas) failed\\033[0m" else "" end)
          + (if .etaSec == null then "" elif .etaSec < 60 then " <1m left" else " ~\(.etaSec / 60 | round)m left" end)
        end' "$tp_file" 2>/dev/null) || continue
    # A run that was killed leaves its file behind: skip it once its process is gone.
    [ -n "$tp_line" ] && kill -0 "${tp_line%% *}" 2>/dev/null && test_progress="${test_progress}  ${tp_line#* }"
done
# --- end test progress --------------------------------------------------------
