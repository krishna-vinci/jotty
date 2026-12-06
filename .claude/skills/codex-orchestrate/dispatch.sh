#!/usr/bin/env bash
# dispatch.sh worktree <task-id>
# dispatch.sh run [--read-only] <task-id> <alias> <workdir> <prompt-file>
# dispatch.sh resume <task-id> <workdir> <prompt-file>
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
PROJECT="$(basename "$REPO")"
RUNS="${CODEX_ORCH_RUNS:-$HOME/.local/state/codex-orchestrate/$PROJECT}"
WORKTREES="${CODEX_ORCH_WORKTREES:-$HOME/$PROJECT-worktrees}"
mkdir -p "$RUNS"

resolve_model() { case "$1" in
  sol61) echo "gpt-6.1-sol" ;; sol62) echo "gpt-6.2-sol" ;;
  fast) echo "opencode-go/deepseek-v4.1-flash" ;; precise) echo "gpt-6.1-terra" ;;
  *) echo "$1" ;; esac; }
resolve_effort() { case "$1" in sol61|sol62|precise) echo "high" ;; *) echo "" ;; esac; }

with_lock() {
  local key; key="$(printf '%s' "$1" | sha1sum | cut -c1-12)"
  exec 9>"$RUNS/.writer-$key.lock"
  flock -n 9 || { echo "another writing task is running in $1" >&2; exit 3; }
}
write_diff() {
  { git -C "$1" diff HEAD
    git -C "$1" ls-files --others --exclude-standard -z |
      while IFS= read -r -d '' f; do git -C "$1" diff --no-index -- /dev/null "$f" || true; done
  } > "$2" 2>/dev/null || true
}

cmd="${1:?usage}"; shift
readonly_task=0
if [[ "$cmd" == "run" && "${1:-}" == "--read-only" ]]; then readonly_task=1; shift; fi

case "$cmd" in
  worktree)
    task="${1:?task-id}"; dir="$WORKTREES/$task"
    git -C "$REPO" worktree add "$dir" -b "codex/$task" >&2
    for nm in frontend-next/node_modules; do
      [[ -d "$REPO/$nm" && ! -e "$dir/$nm" ]] && ln -s "$REPO/$nm" "$dir/$nm"
    done
    echo "$dir"; exit 0 ;;
  run)
    task="${1:?}"; alias_name="${2:?}"; workdir="$(realpath "${3:?}")"; prompt="$(realpath "${4:?}")"
    model="$(resolve_model "$alias_name")"; effort="$(resolve_effort "$alias_name")"; out="$RUNS/$task"
    [[ -e "$out/thread_id" ]] && { echo "task exists; use resume" >&2; exit 2; }
    mkdir -p "$out"; [[ $readonly_task -eq 0 ]] && with_lock "$workdir"
    echo "$model" > "$out/model"; echo "$effort" > "$out/effort"; echo "$readonly_task" > "$out/readonly"
    git -C "$workdir" rev-parse HEAD > "$out/base"; cp "$prompt" "$out/turn-1.md"
    effort_args=(); [[ -n "$effort" ]] && effort_args=(-c "model_reasoning_effort=\"$effort\"")
    cd "$workdir"; set +e
    codex exec -m "$model" "${effort_args[@]}" -s danger-full-access --json -o "$out/last.md" - < "$prompt" >> "$out/events.jsonl" 2>> "$out/stderr.log"
    status=$?; set -e ;;
  resume)
    task="${1:?}"; workdir="$(realpath "${2:?}")"; prompt="$(realpath "${3:?}")"; out="$RUNS/$task"
    thread="$(cat "$out/thread_id")"; model="$(cat "$out/model")"; effort="$(cat "$out/effort" 2>/dev/null || true)"
    readonly_task="$(cat "$out/readonly" 2>/dev/null || echo 0)"; [[ $readonly_task -eq 0 ]] && with_lock "$workdir"
    n=$(ls "$out"/turn-*.md | wc -l); cp "$prompt" "$out/turn-$((n + 1)).md"
    effort_args=(); [[ -n "$effort" ]] && effort_args=(-c "model_reasoning_effort=\"$effort\"")
    cd "$workdir"; set +e
    codex exec resume "$thread" -m "$model" "${effort_args[@]}" -c sandbox_mode='"danger-full-access"' --json -o "$out/last.md" - < "$prompt" >> "$out/events.jsonl" 2>> "$out/stderr.log"
    status=$?; set -e ;;
  *) echo "unknown command" >&2; exit 2 ;;
esac

[[ -s "$out/thread_id" ]] || grep -o -m1 -E '"(thread_id|session_id)":"[^"]+"' "$out/events.jsonl" | cut -d'"' -f4 > "$out/thread_id" || true
if [[ $readonly_task -eq 0 ]]; then write_diff "$workdir" "$out/changes.diff"; changed="$(git -C "$workdir" status --porcelain | wc -l)"; else changed="n/a"; fi
echo "task=$task model=$model effort=${effort:-default} exit=$status dirty_paths=$changed"
echo "--- last message ($out/last.md) ---"; cat "$out/last.md" 2>/dev/null || echo "(none; see stderr.log)"
exit "$status"
