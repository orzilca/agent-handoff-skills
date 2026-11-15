# Handoff Skills

**Don't lose your work when the context window fills up.** Capture a session to a handoff file, then resume it in a fresh session exactly where you left off — before context rot sets in.

Works across coding agents: **Claude Code, Codex CLI, Cursor, Gemini CLI, and Grok Build.**

- **`handoff-prepare`** (alias `handoff-prep`) — captures the current session (goal, changes, decisions, gotchas, next steps) into a lean, machine-readable file under the shared `.handoff/` dir.
- **`handoff-continue`** — loads a handoff file in a fresh session, briefs you on where things stand, and **stops**.
- **Auto context detection** *(optional, Claude Code + Cursor)* — a hook watches context size and offers a handoff before quality degrades. You still decide; nothing runs automatically.

```
/handoff-prepare        # context getting big? dump the state to a file
                        # start a fresh session (however your agent does it)
/handoff-continue       # the fresh session reports where you left off — then waits for you
```

All agents share one project-local **`.handoff/`** dir — prepare in one CLI, continue in another (Claude Code → Codex, Cursor → Claude Code, any direction).

👉 **[See what a handoff file looks like →](examples/sample-handoff.md)**

### The agent never resumes on its own

`handoff-continue` **loads and reports. It does not execute.** It reads the handoff, prints the goal, the current state, the proposed next steps, the gotchas and the open questions — then ends its turn and waits. No edits, no builds, no test runs, no "just starting step 1".

The handoff's `next-steps` is a record of what the *previous* session intended, not a command to the new one. Running `/handoff-continue` means *show me where I left off* — deciding what actually happens next is always your call, in your own words, after you've seen the briefing.

Capture and resume are **separate, explicit commands**; the context hook only *suggests* a handoff and won't run one for you; the session reset itself is always yours.

## Why

Long sessions degrade: quality falls off with the *absolute* amount of accumulated context (a gradient tied to token count, not a cliff at some % of the window), and compaction drops the *why* behind decisions. Starting fresh throws away everything. These skills give you a deliberate seam: dump the state you actually need into a file that survives the reset, then rehydrate a clean session from it. The handoff is written for an agent with **zero** memory of the prior session — telegraphic and dense, so it doesn't waste the fresh window it's meant to save.

## How it's built

One canonical source per skill lives in [`src/`](src/) (hook scripts in [`src/hooks/`](src/hooks/)). A zero-dependency Node generator ([`scripts/generate.mjs`](scripts/generate.mjs)) emits each agent's native format into [`dist/`](dist/). Editing a skill means editing one file in `src/` and rebuilding — every agent stays in sync.

```sh
nvm use          # Node 24 (see .nvmrc)
npm test         # regenerate dist/, verify outputs, run hook unit tests
```

## Install

`dist/` is committed, so you can install without building. Pick your agent.

### Claude Code — plugin (recommended: skills + auto-detection in one step)

```
/plugin marketplace add orzilca/agent-handoff-skills
/plugin install handoff@agent-handoff-skills
```

Commands are namespaced: `/handoff:prepare` and `/handoff:continue` — with the short alias `/handoff:prep`. The plugin registers one hook:

- `UserPromptSubmit` — measures context from the session transcript; at **300k tokens** Claude mentions in one closing line that a handoff is available; at **500k** (configurable, see below) it asks, after finishing your request, whether to write one or keep going.
  Main thread only: silent inside subagents and in desktop sessions spawned by another session (`spawnedFrom`).

### Claude Code — manual (skills only)

```sh
cp -R dist/claude/handoff-prepare  ~/.claude/skills/
cp -R dist/claude/handoff-continue ~/.claude/skills/
mkdir -p ~/.claude/commands && cp dist/claude/commands/*.md ~/.claude/commands/   # /handoff-prep alias
```

Optional auto-detection without the plugin: copy the hook script and register it in `~/.claude/settings.json`:

```sh
mkdir -p ~/.claude/hooks && cp dist/claude/hooks/context-nudge.mjs ~/.claude/hooks/
```

```json
{
  "hooks": {
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "node \"$HOME/.claude/hooks/context-nudge.mjs\"", "timeout": 10 }] }
    ]
  }
}
```

### Cursor

```sh
# commands — global (all projects)
mkdir -p ~/.cursor/commands && cp dist/cursor/*.md ~/.cursor/commands/
# or per-project
mkdir -p .cursor/commands && cp dist/cursor/*.md .cursor/commands/
```

Optional auto-detection (per-project; Cursor hooks run from the project root):

```sh
mkdir -p .cursor/hooks && cp dist/cursor/hooks/context-nudge.mjs .cursor/hooks/
cp dist/cursor/hooks/hooks.json .cursor/hooks.json   # merge manually if you already have hooks
```

Cursor only exposes context stats to its `preCompact` hook, so the nudge appears when compaction is about to run — the exact moment a handoff beats a lossy summary.

### Codex CLI

```sh
cp dist/codex/*.md ~/.codex/prompts/
```

### Gemini CLI

```sh
mkdir -p ~/.gemini/commands && cp dist/gemini/*.toml ~/.gemini/commands/
```

### Grok Build

Grok Build reads Claude-format skills natively — install the Claude manual package (skills only; hooks are not supported):

```sh
cp -R dist/claude/handoff-prepare  ~/.claude/skills/
cp -R dist/claude/handoff-continue ~/.claude/skills/
```

Restart your agent (or start a new session) so it picks up the new commands.

> Codex CLI, Gemini CLI, and Grok Build don't expose context usage to hooks, so auto-detection isn't available there — run `handoff-prepare` manually when context gets big.

## Auto-detection: how it works and how to tune it

The Claude Code hook reads the session transcript's token usage after each prompt. When usage crosses a threshold it injects a note telling Claude to *ask you* (via a question dialog) whether to write a handoff now — and not to run anything until you answer.

There are **two tiers, and each fires at most once**: a one-line mention at **300k tokens** (your request is handled normally, nothing blocks), and a single question at **500k** for sessions that kept going. Answer "Keep going" and it's silent for the rest of the session. Both re-arm if usage drops back under 300k (e.g. after compaction or a handoff); readings from failed API responses and stale pre-compaction usage are ignored.

Thresholds are **absolute tokens, not a percentage** — degradation tracks total accumulated context, not window size. The defaults assume a 1M window: on a 200k window (e.g. models without `[1m]`, or `CLAUDE_CODE_DISABLE_1M_CONTEXT=1`) auto-compact runs first and the nudge never fires, so lower the thresholds there. Prefer compaction instead? `/autocompact 500k` is the built-in alternative. Tune with a comma-separated environment variable:

```sh
export HANDOFF_NUDGE_TOKENS=150000,300000   # nudge earlier (default: 300000,500000)
export HANDOFF_NUDGE_TOKENS=250000          # a single tier
export HANDOFF_NUDGE_TOKENS=0               # off, without uninstalling the hook
```

Fail-safe by design: if the transcript format changes or anything errors, the hook exits silently and you simply don't get a nudge — your session is never affected.

## Usage

```
# When context is getting large (or when the nudge asks):
/handoff-prepare          # or /handoff-prep · plugin: /handoff:prep

# Then start a fresh session (Claude: /clear · Gemini: /clear · Codex: /new · Cursor: new chat).

# In the fresh session:
/handoff-continue                      # loads the newest handoff automatically
/handoff-continue my-topic             # or match a handoff by name substring
/handoff-continue path/to/handoff.md   # or by explicit path
```

`/handoff-continue` ends with a briefing and a stop — it tells you what's done, what's next and what to watch for, then waits. Reply with which step to take (or something else entirely) and work starts there.

All handoffs land in the project-local **`.handoff/`** dir, shared by every agent — so "prepare in Claude Code, continue in Codex" is just running the continue command there. (Handoffs written by v1.1 and earlier live in the old per-agent dirs; `handoff-continue` still finds those.) Add `.handoff/` to your `.gitignore` unless you want handoffs in the repo.

## Upgrading from 1.x

**`handoff-prep-continue` (`/handoff-prepc`) and its `SessionStart` auto-resume hook are gone.** They armed a marker that made the next session load a handoff and start working on it by itself — the one behavior this project should never have had. Use `handoff-prepare`, then `handoff-continue` in the fresh session.

Plugin users get this on `/plugin update`. Manual installs should clean up the leftovers:

```sh
rm -rf ~/.claude/skills/handoff-prep-continue ~/.claude/commands/handoff-prepc.md ~/.claude/hooks/session-start-resume.mjs
```

Then drop the `SessionStart` block from `~/.claude/settings.json`. Existing handoff files are unchanged and still load.

## License

MIT — see [LICENSE](LICENSE).
