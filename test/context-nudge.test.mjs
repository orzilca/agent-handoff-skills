import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'hooks', 'context-nudge.mjs');

const assistant = (inputTokens, extra = {}) =>
  JSON.stringify({
    type: 'assistant',
    message: { usage: { input_tokens: inputTokens, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } },
    ...extra,
  });

let dir, stateDir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nudge-test-'));
  stateDir = join(dir, 'state');
});

function run({ lines, sessionId = 's1', threshold = 1000, transcriptPath, stdin, input = {}, desktop }) {
  let path = transcriptPath;
  if (path === undefined) {
    path = join(dir, 'transcript.jsonl');
    writeFileSync(path, lines.join('\n') + '\n');
  }
  const env = { ...process.env, HANDOFF_NUDGE_STATE_DIR: stateDir, HANDOFF_DESKTOP_SESSIONS_DIR: join(dir, 'desktop') };
  for (const k of ['CLAUDE_CODE_HOST_SESSION_ID', 'CLAUDE_CODE_ACCOUNT_UUID', 'CLAUDE_CODE_ORGANIZATION_UUID']) delete env[k];
  if (desktop) {
    const recDir = join(dir, 'desktop', 'acct', 'org');
    mkdirSync(recDir, { recursive: true });
    writeFileSync(join(recDir, 'local_x.json'), JSON.stringify(desktop));
    Object.assign(env, { CLAUDE_CODE_HOST_SESSION_ID: 'local_x', CLAUDE_CODE_ACCOUNT_UUID: 'acct', CLAUDE_CODE_ORGANIZATION_UUID: 'org' });
  }
  if (threshold === null) delete env.HANDOFF_NUDGE_TOKENS;
  else env.HANDOFF_NUDGE_TOKENS = [].concat(threshold).join(',');
  const res = spawnSync(process.execPath, [script], {
    input: stdin ?? JSON.stringify({ session_id: sessionId, transcript_path: path, ...input }),
    encoding: 'utf8',
    env,
  });
  assert.equal(res.status, 0, 'hook must always exit 0');
  return res.stdout.trim();
}

const parseNudge = (out) => JSON.parse(out).hookSpecificOutput;

test('below threshold → silent', () => {
  assert.equal(run({ lines: [assistant(500)] }), '');
});

test('above threshold → emits additionalContext', () => {
  const out = parseNudge(run({ lines: [assistant(1500)] }));
  assert.equal(out.hookEventName, 'UserPromptSubmit');
  assert.match(out.additionalContext, /~2k tokens/);
  assert.match(out.additionalContext, /handoff-prepare/);
  assert.doesNotMatch(out.additionalContext, /prep-continue/);
});

test('first tier is a closing mention, not a blocking question', () => {
  const out = parseNudge(run({ lines: [assistant(1500)], threshold: [1000, 2000] })).additionalContext;
  assert.doesNotMatch(out, /AskUserQuestion|Before handling/);
  assert.match(out, /handled normally/);
  assert.match(out, /not run unless they ask/);
});

test('top tier asks after the request, never before', () => {
  const out = parseNudge(run({ lines: [assistant(2500)], threshold: [1000, 2000] })).additionalContext;
  assert.match(out, /after completing the current request, ask with AskUserQuestion/);
  assert.match(out, /Write a handoff/);
  assert.match(out, /Keep going/);
  assert.match(out, /Neither skill runs until the user picks/);
  assert.doesNotMatch(out, /Before handling/);
});

test('API-error entries with zero usage are skipped, state kept', () => {
  const err = assistant(0, { isApiErrorMessage: true, message: { model: '<synthetic>', usage: { input_tokens: 0 } } });
  assert.match(run({ lines: [assistant(1500)] }), /additionalContext/);
  assert.equal(run({ lines: [assistant(1500), err] }), '', 'must not re-arm and re-nudge');
  assert.equal(run({ lines: [assistant(1600)] }), '');
});

test('zero-usage assistant entry falls back to the previous reading', () => {
  assert.match(run({ lines: [assistant(1500), assistant(0)] }), /additionalContext/);
});

test('compact boundary after the last response wins over stale usage', () => {
  const t = [1000, 2000];
  const boundary = (post) => JSON.stringify({ type: 'system', subtype: 'compact_boundary', compactMetadata: { preTokens: 2600, postTokens: post } });
  assert.match(run({ lines: [assistant(1500)], threshold: t }), /additionalContext/);
  assert.equal(run({ lines: [assistant(2600), boundary(300)], threshold: t }), '', 'no tier-2 nudge right after compacting');
  assert.match(parseNudge(run({ lines: [assistant(1500)], threshold: t })).additionalContext, /past the 1k/, 're-armed by the drop');
});

test('cache tokens count toward total', () => {
  const line = JSON.stringify({
    type: 'assistant',
    message: { usage: { input_tokens: 100, cache_read_input_tokens: 800, cache_creation_input_tokens: 200 } },
  });
  assert.match(run({ lines: [line] }), /additionalContext/);
});

test('uses the last assistant entry, not earlier ones', () => {
  assert.equal(run({ lines: [assistant(5000), assistant(200)] }), '');
});

test('nudges only once per session', () => {
  assert.match(run({ lines: [assistant(1500)] }), /additionalContext/);
  assert.equal(run({ lines: [assistant(1600)] }), '');
});

test('re-arms after usage drops below threshold', () => {
  assert.match(run({ lines: [assistant(1500)] }), /additionalContext/);
  assert.equal(run({ lines: [assistant(100)] }), '');
  assert.match(run({ lines: [assistant(1500)] }), /additionalContext/);
});

test('separate sessions nudge independently', () => {
  assert.match(run({ lines: [assistant(1500)], sessionId: 'a' }), /additionalContext/);
  assert.match(run({ lines: [assistant(1500)], sessionId: 'b' }), /additionalContext/);
});

test('skips sidechain entries', () => {
  assert.equal(run({ lines: [assistant(200), assistant(9000, { isSidechain: true })] }), '');
});

test('ignores malformed lines and non-assistant entries', () => {
  const lines = ['not json', JSON.stringify({ type: 'user' }), assistant(1500), '{"type":"progress"}'];
  assert.match(run({ lines }), /additionalContext/);
});

test('missing transcript → silent exit 0', () => {
  assert.equal(run({ transcriptPath: join(dir, 'nope.jsonl') }), '');
});

test('garbage stdin → silent exit 0', () => {
  assert.equal(run({ lines: [assistant(1500)], stdin: 'not json' }), '');
});

test('no usage entries at all → silent', () => {
  assert.equal(run({ lines: [JSON.stringify({ type: 'user' })] }), '');
});

test('threshold env override respected', () => {
  assert.equal(run({ lines: [assistant(150000)], threshold: 200000 }), '');
  assert.match(run({ lines: [assistant(150000)], threshold: 100000 }), /additionalContext/);
});

test('defaults to 300k then 500k', () => {
  assert.equal(run({ lines: [assistant(299000)], threshold: null }), '');
  assert.match(parseNudge(run({ lines: [assistant(310000)], threshold: null })).additionalContext, /past the 300k/);
  assert.equal(run({ lines: [assistant(499000)], threshold: null }), '', 'no second nudge below 500k');
  assert.match(parseNudge(run({ lines: [assistant(510000)], threshold: null })).additionalContext, /past the 500k/);
});

test('silent inside a subagent', () => {
  assert.equal(run({ lines: [assistant(1500)], input: { agent_id: 'a1', agent_type: 'Explore' } }), '');
});

test('silent in a desktop session spawned by another session', () => {
  assert.equal(run({ lines: [assistant(1500)], desktop: { spawnedFrom: { sessionId: 'local_parent' } } }), '');
});

test('fires in a top-level desktop session', () => {
  assert.match(run({ lines: [assistant(1500)], desktop: { sessionId: 'local_x' } }), /additionalContext/);
});

test('second tier nudges again, escalated', () => {
  const t = [1000, 2000];
  assert.match(parseNudge(run({ lines: [assistant(1500)], threshold: t })).additionalContext, /past the 1k/);
  assert.equal(run({ lines: [assistant(1900)], threshold: t }), '', 'silent between tiers');
  const second = parseNudge(run({ lines: [assistant(2500)], threshold: t })).additionalContext;
  assert.match(second, /past the 2k/);
  assert.match(second, /already mentioned earlier/);
  assert.match(second, /AskUserQuestion/);
  assert.equal(run({ lines: [assistant(9000)], threshold: t }), '', 'top tier fires once');
});

test('crossing both tiers at once fires only the higher nudge', () => {
  const out = parseNudge(run({ lines: [assistant(5000)], threshold: [1000, 2000] })).additionalContext;
  assert.match(out, /past the 2k/);
  assert.equal(run({ lines: [assistant(6000)], threshold: [1000, 2000] }), '');
});

test('a first-ever nudge never claims an earlier offer was made', () => {
  // hook installed mid-session, or state reaped from tmp: tier 2 with nothing fired
  const out = parseNudge(run({ lines: [assistant(5000)], threshold: [1000, 2000] })).additionalContext;
  assert.doesNotMatch(out, /already mentioned/);
});

test('a v1.x state file does not suppress nudges', () => {
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(join(stateDir, 's1.nudged'), '180000'); // pre-2.0 format: a token count
  assert.match(run({ lines: [assistant(1500)] }), /additionalContext/);
});

test('HANDOFF_NUDGE_TOKENS=0 disables the nudge', () => {
  assert.equal(run({ lines: [assistant(999999)], threshold: 0 }), '');
});

test('dropping below the first tier re-arms both', () => {
  const t = [1000, 2000];
  assert.match(run({ lines: [assistant(2500)], threshold: t }), /additionalContext/);
  assert.equal(run({ lines: [assistant(100)], threshold: t }), '');
  assert.match(parseNudge(run({ lines: [assistant(1500)], threshold: t })).additionalContext, /past the 1k/);
});
