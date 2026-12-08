---
name: handoff-prepare
description: Use when the context window is getting large and the user wants to continue in a fresh session. Captures everything done this session (changes, decisions, caveats, next steps) into a self-contained handoff file, then tells the user to start a fresh session and run handoff-continue. Triggers on "handoff", "prepare handoff", "continue in a new session", "context is too big", "compact and continue".
---

# Handoff Prepare

Capture the current session into a handoff file a fresh session can resume from.

## Scope — writing the file is the entire task

- Write the handoff. Nothing else.
- Do **not** start, finish, fix, tidy, or commit work you notice while gathering. Unfinished work goes in `next-steps`, not into the working tree.
- Do **not** re-run tests, re-read files you already know, or re-verify the handoff after writing it. (Confirming a `path:line` you're about to cite is fine — a wrong line number costs the next session more than the lookup costs you.) Report what this session actually established; mark anything unverified as unverified.
- Resuming is a separate, explicit step the user takes: they start a fresh session ({{FRESH_SESSION}}), then run {{CONTINUE_CMD}}. Never claim the context was cleared — only the user can do that.

## Workflow

1. **Gather from the conversation, not just the disk**: goal, what was done and why, dead ends, what broke, what's open, which files mattered (including ones only read). The diff is on disk; the reasoning only exists in this context — that is the part worth saving.
2. **Git state** — only if a git repo: `git status --short` and `git log --oneline -5` (single commands, no pipes). Otherwise skip.
3. **Write the file** to `{{HANDOFF_DIR}}{timestamp}-{slug}.md` in the format below.
   - `mkdir -p {{HANDOFF_DIR}}` first. Timestamp: `date +%Y%m%d-%H%M%S`. Slug: 2-4 distinctive kebab-case words ({{CONTINUE_CMD}} matches on it).
   - Project-local dir, not system temp — the path must survive the reset.
4. **End your reply with the closing block** below. No summary of the handoff's contents in chat — the file is the deliverable.

## Handoff format

The file is read by an agent with **zero** memory of this session, not by a human. Every token it wastes is context the next session loses.

- **Telegraphic.** Fragments over sentences. Cover the substance; no filler sections, no redundant summaries, no boilerplate, no restating the obvious.
- **Reference, don't restate.** `path:line`, never pasted file contents.
- **Why over what.** The diff shows what changed; record why, and what to watch out for.
- **Omit any empty section.** No "N/A", no placeholder rows.
- **Target ≤60 lines. Hard cap 100.** If it runs long, cut prose — never cut `next-steps`, `dead-ends`, `gotchas`, or `open-questions`.
- **Redact secrets.** No keys, tokens, passwords, PII.

Write like this:

```
- M src/router.ts:42 — limiter mounted on /v1/search only; export+bulk still open
- sliding window — fixed-window doubles burst at boundary; rejected: token bucket (overkill)
```

Not like this:

```
- We modified the router file to add the rate limiting middleware. This was an
  important change because it ensures that requests are properly limited.
```

### Template

```markdown
# handoff: {slug}
generated: {timestamp}
goal: {1-2 sentences}

## next-steps  <!-- resume here -->
1. {concrete action + file to touch}
2. ...

## state
- done: {thing} — {how/why}
- wip: {thing} — {where it stands, what's left}
- todo: {thing}

## changes
- {A|M|D} {path:line} — {why}

## key-files
- {path:line} — {why it matters; files read but not changed — skip ones already in changes}

## decisions
- {decision} — {why}; rejected: {alternative — why not}

## dead-ends
- {approach tried} — {why it failed / symptom}

## verified
- works: {behavior} — {how verified}
- unverified: {thing} — {why not checked}
- broken: {what} — {symptom}

## gotchas
- {fragile assumption, env quirk, sharp edge}

## git
- branch: {name}
- uncommitted: {paths, or "clean"}
- recent: {last few one-line commits}

## open-questions
- {decision the next session must make}
```

## Closing block (print this last)

After writing the file, end your reply with exactly this, filled in — no extra commentary after it:

```
Handoff written: {{HANDOFF_DIR}}{timestamp}-{slug}.md

To continue in a fresh session:
  1. Start a fresh session ({{FRESH_SESSION}})
  2. Run {{CONTINUE_CMD}}   (loads the newest handoff automatically)

Or target this one explicitly: {{CONTINUE_CMD}} {slug}
```

## Common mistakes

- Doing "one last fix" before writing → the handoff no longer matches the tree. Write first; the next session does the work.
- Padding the file with prose → the next session pays for every token. Telegraphic, always.
- Summarizing only file changes → next session redoes abandoned approaches. Capture the why in `decisions` and failed attempts in `dead-ends`.
- Claiming context is cleared → you can't; only the user can.
- Vague slug → `{{CONTINUE_CMD}} <name>` can't find it.
