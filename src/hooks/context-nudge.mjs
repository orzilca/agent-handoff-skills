#!/usr/bin/env node
// Claude Code UserPromptSubmit hook: when context crosses an absolute token
// threshold, inject a nudge telling Claude to offer a handoff via AskUserQuestion.
// Absolute (not %) because quality degrades by token count regardless of window size.
// Two tiers: a first offer, then one escalated reminder for sessions that ran on.
// Main thread only: silent in subagents and in desktop sessions spawned by another session.
// Must never break the session: all failures exit 0 with no output.
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';

const DEFAULT_THRESHOLDS = [300000, 500000];
const raw = (process.env.HANDOFF_NUDGE_TOKENS || '').trim();
const parsed = raw
  .split(',')
  .map((s) => Number(s.trim()))
  .filter((n) => n > 0)
  .sort((a, b) => a - b);
// explicit 0 disables; anything else unparseable falls back to the defaults
const THRESHOLDS = raw === '0' ? [] : parsed.length ? parsed : DEFAULT_THRESHOLDS;
const STATE_DIR = process.env.HANDOFF_NUDGE_STATE_DIR || join(tmpdir(), 'handoff-nudge');
const TAIL_BYTES = 8 * 1024 * 1024;
const PREPARE_CMD = process.env.HANDOFF_PREPARE_CMD || 'handoff-prepare';
const CONTINUE_CMD = process.env.HANDOFF_CONTINUE_CMD || 'handoff-continue';
const DESKTOP_SESSIONS_DIR = process.env.HANDOFF_DESKTOP_SESSIONS_DIR
  || join(homedir(), 'Library', 'Application Support', 'Claude', 'claude-code-sessions');

function isSpawnedDesktopSession() {
  const { CLAUDE_CODE_HOST_SESSION_ID: id, CLAUDE_CODE_ACCOUNT_UUID: acct, CLAUDE_CODE_ORGANIZATION_UUID: org } = process.env;
  if (!id || !acct || !org) return false;
  const record = join(DESKTOP_SESSIONS_DIR, acct, org, id + '.json');
  if (!existsSync(record)) return false;
  return Boolean(JSON.parse(readFileSync(record, 'utf8')).spawnedFrom);
}

function contextTokens(path) {
  const fd = openSync(path, 'r');
  try {
    const size = fstatSync(fd).size;
    const len = Math.min(size, TAIL_BYTES);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    let lines = buf.toString('utf8').split('\n');
    if (size > len) lines = lines.slice(1);
    for (let i = lines.length - 1; i >= 0; i--) {
      let entry;
      try { entry = JSON.parse(lines[i]); } catch { continue; }
      if (entry.type !== 'assistant' || entry.isSidechain) continue;
      const u = entry.message && entry.message.usage;
      if (u && typeof u.input_tokens === 'number') {
        return u.input_tokens + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
      }
    }
    return null;
  } finally {
    closeSync(fd);
  }
}

try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  if (input.agent_id || isSpawnedDesktopSession()) process.exit(0);
  const tokens = contextTokens(input.transcript_path);
  if (tokens != null) {
    // .tier, not the v1.x .nudged: that file held a token count, which would read as a huge tier
    const state = join(STATE_DIR, (input.session_id || 'unknown') + '.tier');
    const tier = THRESHOLDS.filter((t) => tokens >= t).length;
    const fired = existsSync(state) ? Number(readFileSync(state, 'utf8').trim()) || 0 : 0;
    if (tier === 0) {
      // dropped below the first threshold (compaction/clear) → re-arm every tier
      if (existsSync(state)) unlinkSync(state);
    } else if (tier > fired) {
      mkdirSync(STATE_DIR, { recursive: true });
      writeFileSync(state, String(tier));
      const k = (n) => Math.round(n / 1000) + 'k';
      const escalated = fired > 0; // only claim a prior offer if one actually fired
      console.log(JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'UserPromptSubmit',
          additionalContext:
            `[handoff-skills] Context is ~${k(tokens)} tokens (crossed ${k(THRESHOLDS[tier - 1])}). ` +
            (escalated
              ? 'This session is now well past the point where output quality degrades, and it was already offered a handoff earlier. Raise it once more, plainly: '
              : 'Long contexts degrade output quality. ') +
            'Before handling this prompt, use the AskUserQuestion tool to offer a session handoff. ' +
            `Options: "Write a handoff" — run the ${PREPARE_CMD} skill, then the user starts a fresh session and runs ${CONTINUE_CMD} there; ` +
            '"Keep going" — continue this session as-is. ' +
            'Do not run either skill until the user picks. If the user declines, respect that and do not ask again at this level.',
        },
      }));
    }
  }
} catch {
  // fail silent by design
}
process.exit(0);
