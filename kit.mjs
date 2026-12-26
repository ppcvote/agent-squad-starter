#!/usr/bin/env node
// agent-squad-starter: turns one sentence into a work order, and refuses to
// close it until the delivery has evidence and someone else has reviewed it.
// No dependencies, no network, no model calls. It only reads and writes files
// under --root (default: the current folder).
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const FILES = ['ORDER.md', 'DELIVERY.md', 'REVIEW.md', 'GOLIVE.md'];
const LANGS = ['en', 'zh-TW'];
// Phrases that claim success without showing anything. A piece of evidence made
// only of these is refused. The list is short on purpose and will miss some.
const HOLLOW = /^(all |it |it's |is |everything |看起來|都|已經|已)*(done|ok|okay|yes|pass|passed|works|fine|good|looks (good|fine|ok)( to me)?|lgtm|tested|checked|confirmed|完成|做完了?|做好了?|好了|沒問題|正常|可以|測試|測過了?|檢查過了?|確認過了?|通過|過了)$/i;
// Answers that mean "this has not happened".
const NOT_YET = /^(none|no|nope|n\/a|na|tbd|todo|pending|unknown|not (yet|tested|done|needed).*|無|都?沒有|還沒.*|(尚未|沒有?|未)(備份|試跑|做|跑|測|測試|看|確認|定)過?|待(定|補|辦|確認)|不用|不需要|[-?？]+)$/i;

const USAGE = `Usage: node kit.mjs <command> [--root <folder>]

  new <id> "<one sentence>" --due YYYY-MM-DD [--lang en|zh-TW]
  check <id> [order|delivery|review|ship|close]   default: every stage up to close
  close <id>                                      refuses unless every stage passes
  defer <id> YYYY-MM-DD --why "<reason>"
  drop <id> --why "<reason>"
  patrol [--today YYYY-MM-DD]                     exit 1 when something is overdue`;

class UserError extends Error {}

// ---------- parsing ----------

const readText = (path) => readFileSync(path, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

export function parse(text) {
  const doc = { fields: {}, sections: {}, blanks: 0 };
  const visible = text.replace(/<!--[\s\S]*?-->/g, '');
  doc.blanks = (visible.match(/\[\[(?!\s)[^\]]*\]\]|\{\{(id|say|due)\}\}/g) || []).length;
  let section = null;
  for (const line of visible.split('\n')) {
    const heading = line.match(/^##\s+(.+?)\s*$/);
    if (heading) {
      // "## 目標 Goal" and "## Goal" both become "goal"
      section = (heading[1].match(/[A-Za-z][A-Za-z ]*$/) || [heading[1]])[0].trim().toLowerCase();
      doc.sections[section] ??= []; // a repeated heading adds to the first one
    } else if (section) {
      if (line.trim()) doc.sections[section].push(line.trim());
    } else {
      const field = line.match(/^([A-Z][A-Za-z ]*?)\s*[:：]\s*(.*)$/);
      if (field) doc.fields[field[1].toLowerCase()] = field[2].trim();
    }
  }
  return doc;
}

// "- [A1] left | right | more" -> { id: 'A1', parts: ['left', 'right', 'more'] }
export function items(lines = []) {
  return lines.map((line) => line.match(/^[-*]\s*\[([A-Z]\d+)\]\s*(.*)$/)).filter(Boolean)
    .map((m) => ({ id: m[1], parts: m[2].split(/[|｜]/).map((p) => p.trim()) }));
}

// A line the parser cannot read must never be skipped quietly: it could be an
// open P1 or a condition nobody answered.
function unreadable(lines = [], id, example) {
  return lines.filter((line) => !new RegExp(`^[-*]\\s*\\[${id}\\]`).test(line))
    .map((line) => `cannot read this line: ${line.slice(0, 60)}  (write it as: ${example})`);
}

const isNone = (value) => /^(none|no|nothing|n\/a|無|沒有|都沒有)[.。]?$/i.test((value || '').trim());

// Only the opening words decide, so "沒看到舊價格" stays a real observation.
const isNotYet = (text = '') => NOT_YET.test(text.trim().split(/[,，、.。;；(（]/)[0].trim());

const isHollow = (text) => text.replace(/\p{Extended_Pictographic}|\uFE0F/gu, '').split(/[,，、.。!！;；]/)
  .map((piece) => piece.trim()).every((piece) => !piece || HOLLOW.test(piece));

// "chat A (writer), 2030-01-04" -> ['chat', 'a']
function nameWords(name = '') {
  const lower = name.toLowerCase();
  const words = (text) => text.match(/[\p{L}\p{N}]+/gu) || [];
  const bare = words(lower.replace(/[(（][^)）]*[)）]/g, ' ').replace(/\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/g, ' '));
  return bare.length ? bare : words(lower);
}

const chatLabel = (name = '') => name.match(/(?:\bchat\s+|對話\s*)([a-z0-9]{1,2})(?![a-z0-9])/i)?.[1].toLowerCase();

// "Claude (chat A)" and "Claude (chat B)" are two chats. Without such labels,
// two names count as the same when one contains the other, word for word.
function same(a, b) {
  if (chatLabel(a) && chatLabel(b)) return chatLabel(a) === chatLabel(b);
  const [short, long] = [nameWords(a), nameWords(b)].sort((x, y) => x.length - y.length)
    .map((words) => ` ${words.join(' ')} `);
  return Boolean(short.trim()) && long.includes(short);
}

function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// ---------- the job on disk ----------

function jobDir(root, id) {
  if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(id || '')) {
    throw new UserError('The id must be lowercase letters, digits and dashes, for example "holiday-notice".');
  }
  return join(root, 'jobs', id);
}

function load(root, id) {
  const dir = jobDir(root, id);
  if (!existsSync(dir)) throw new UserError(`No job called "${id}" under ${join(root, 'jobs')}.`);
  const job = { root, id, dir };
  for (const file of FILES) {
    const path = join(dir, file);
    job[file] = existsSync(path) ? parse(readText(path)) : null;
  }
  return job;
}

// Every evidence part that starts with "file", with its path ('' when unreadable)
function evidenceFiles(job) {
  return items(job['DELIVERY.md']?.sections.evidence)
    .flatMap((item) => item.parts.slice(1))
    .map((part) => part.replace(/`/g, '').trim())
    .filter((part) => /^files?\s*([:：]|$)/i.test(part))
    .map((part) => part.replace(/^files?\s*[:：]?\s*/i, ''));
}

const isFile = (path) => existsSync(path) && statSync(path).isFile();

// Changes when the order, the delivery, or any file named as evidence changes.
// The reviewer writes it down, so a later edit makes the review out of date.
export function fingerprint(job) {
  const hash = createHash('sha256');
  const paths = [join(job.dir, 'ORDER.md'), join(job.dir, 'DELIVERY.md'),
    ...evidenceFiles(job).map((file) => resolve(job.root, file))];
  for (const path of paths) {
    hash.update(isFile(path) ? readFileSync(path).toString('latin1').replace(/\r\n/g, '\n') : 'missing');
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 12);
}

// ---------- the gates: each returns a list of problems ----------

function requireSections(doc, names) {
  return names.filter((name) => !doc.sections[name]?.length)
    .map((name) => `section "${name}" is missing or empty`);
}

function requireFields(doc, names) {
  return names.filter((name) => !doc.fields[name]).map((name) => `"${name}:" is missing or empty`);
}

// Like requireFields, but "none" and "not yet" do not count as an answer.
function requireAnswers(doc, names) {
  return [...requireFields(doc, names),
    ...names.filter((name) => isNotYet(doc.fields[name]))
      .map((name) => `"${name}:" says "${doc.fields[name]}", which means it has not happened; write what was done`)];
}

function goLiveNeeds(job) {
  const { ships, touches } = job['ORDER.md']?.fields || {};
  return { ships: /^yes$/i.test(ships || ''), touches: Boolean(touches) && !isNone(touches) };
}

function untouched(doc) {
  return doc.blanks ? [`${doc.blanks} [[blank]] still to fill in`] : [];
}

const GATES = {
  order(job) {
    const doc = job['ORDER.md'];
    if (!doc) return ['ORDER.md does not exist'];
    const problems = [...untouched(doc),
      ...requireFields(doc, ['worker', 'due', 'touches', 'ships']),
      ...requireSections(doc, ['goal', 'why', 'done when', 'off limits'])];
    if (doc.fields.due && !isDate(doc.fields.due)) problems.push('"Due:" must be a real date, YYYY-MM-DD');
    if (doc.fields.ships && !/^(yes|no)$/i.test(doc.fields.ships)) problems.push('"Ships:" must be yes or no');
    const conditions = items(doc.sections['done when']);
    problems.push(...unreadable(doc.sections['done when'], 'A\\d+', '- [A1] condition | how to check it'));
    if (!conditions.length) problems.push('"done when" needs at least one "- [A1] condition | how to check it"');
    const seen = new Set();
    for (const { id, parts } of conditions) {
      if (seen.has(id)) problems.push(`[${id}] is used twice`);
      seen.add(id);
      if (!parts[0] || !parts[1]) problems.push(`[${id}] needs both a condition and a way to check it`);
    }
    return problems;
  },

  delivery(job) {
    const doc = job['DELIVERY.md'];
    if (!doc) return ['DELIVERY.md does not exist'];
    const problems = [...untouched(doc), ...requireFields(doc, ['worker']),
      ...requireSections(doc, ['result', 'evidence', 'not done', 'assumed'])];
    const evidence = items(doc.sections.evidence);
    problems.push(...unreadable(doc.sections.evidence, 'A\\d+', '- [A1] pass | what you saw'));
    const wanted = items(job['ORDER.md']?.sections['done when']).map((item) => item.id);
    for (const id of wanted) {
      const lines = evidence.filter((item) => item.id === id);
      if (lines.length !== 1) {
        problems.push(`[${id}] needs exactly one evidence line, found ${lines.length}`);
        continue;
      }
      const [status, ...proof] = lines[0].parts;
      if (!/^(pass|fail|not tested)$/i.test(status)) {
        problems.push(`[${id}] must start with pass, fail or not tested`);
      } else if (!/^pass$/i.test(status)) {
        problems.push(`[${id}] is "${status}", so the order is not finished`);
      } else if (!proof.some((part) => part && !isHollow(part) && !isNotYet(part))) {
        problems.push(`[${id}] says pass but shows no evidence`);
      }
    }
    for (const { id } of evidence) {
      if (!wanted.includes(id)) problems.push(`[${id}] is not in the order`);
    }
    for (const file of evidenceFiles(job)) {
      if (!file || !isFile(resolve(job.root, file))) problems.push(`evidence file not found: ${file || '(no path given)'}; put one path after "file:" and any note after the next "|"`);
    }
    return problems;
  },

  review(job) {
    const doc = job['REVIEW.md'];
    if (!doc) return ['REVIEW.md does not exist'];
    const problems = [...untouched(doc),
      ...requireFields(doc, ['reviewer', 'reviewed', 'verdict']),
      ...requireSections(doc, ['checked', 'findings'])];
    const { reviewer, reviewed, verdict } = doc.fields;
    const workers = [job['ORDER.md']?.fields.worker, job['DELIVERY.md']?.fields.worker];
    if (reviewer && workers.some((worker) => same(worker, reviewer))) {
      problems.push(`the worker cannot review their own delivery (${reviewer}); if they were two chats, name them "chat A" and "chat B"`);
    }
    if (reviewed && reviewed !== fingerprint(job)) {
      problems.push(`the review is for ${reviewed}, but the delivery is now ${fingerprint(job)}; review it again`);
    }
    if (verdict && !/^(pass|return)$/i.test(verdict)) problems.push('"Verdict:" must be pass or return');
    if (/^return$/i.test(verdict || '')) problems.push('the reviewer returned it');
    const findings = doc.sections.findings?.filter((line) => !isNone(line.replace(/^[-*]\s*/, '')));
    problems.push(...unreadable(findings, 'P[012]', '- [P1] where | what is wrong | how to fix it, or just: none'));
    const blocking = items(doc.sections.findings).filter((item) => /^P[01]$/.test(item.id));
    if (/^pass$/i.test(verdict || '') && blocking.length) {
      problems.push(`verdict is pass, but ${blocking.length} P0/P1 finding(s) are still open`);
    }
    return problems;
  },

  ship(job) {
    const order = job['ORDER.md']?.fields || {};
    const { ships, touches } = goLiveNeeds(job);
    if (!ships && !touches) return [];
    const doc = job['GOLIVE.md'];
    if (!doc) return ['GOLIVE.md does not exist'];
    const problems = ships ? requireAnswers(doc, ['backup', 'dry run']) : [];
    if (touches) {
      const approver = doc.fields['approved by'];
      const agents = [order.worker, job['DELIVERY.md']?.fields.worker, job['REVIEW.md']?.fields.reviewer];
      if (!approver || isNotYet(approver)) {
        problems.push(`it touches "${order.touches}", so "Approved by:" needs a person's name`);
      } else if (agents.some((agent) => same(agent, approver))) {
        problems.push('"Approved by:" cannot be the worker or the reviewer');
      }
    }
    return problems;
  },

  close(job) {
    if (!goLiveNeeds(job).ships) return [];
    return job['GOLIVE.md'] ? requireAnswers(job['GOLIVE.md'], ['read back']) : ['GOLIVE.md does not exist'];
  },
};
const STAGES = Object.keys(GATES);

// Runs the gates in order and stops at the first one that fails.
export function inspect(job, upTo = 'close') {
  const results = [];
  for (const stage of STAGES.slice(0, STAGES.indexOf(upTo) + 1)) {
    const problems = GATES[stage](job);
    const { ships, touches } = goLiveNeeds(job);
    const skipped = (stage === 'ship' && !ships && !touches) || (stage === 'close' && !ships);
    results.push({ stage, problems, skipped });
    if (problems.length) break;
  }
  return results;
}

// ---------- the ledger: append only, one JSON object per line ----------

const ledgerPath = (root) => join(root, 'ledger.jsonl');

function record(root, entry) {
  appendFileSync(ledgerPath(root), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
}

function readLedger(root) {
  if (!existsSync(ledgerPath(root))) return new Map();
  const jobs = new Map();
  readText(ledgerPath(root)).split('\n').forEach((line, index) => {
    if (!line.trim()) return;
    let entry;
    try { entry = JSON.parse(line); } catch { throw new UserError(`ledger.jsonl line ${index + 1} is not valid JSON.`); }
    const job = jobs.get(entry.id) || { id: entry.id, deferred: 0 };
    if (entry.event === 'open') Object.assign(job, { say: entry.say, due: entry.due, state: 'open' });
    if (entry.event === 'defer') Object.assign(job, { due: entry.due, deferred: job.deferred + 1 });
    if (entry.event === 'close' || entry.event === 'drop') job.state = entry.event;
    jobs.set(entry.id, job);
  });
  return jobs;
}

function openJob(root, id) {
  const job = readLedger(root).get(id);
  if (job?.state !== 'open') throw new UserError(`"${id}" is not open in the ledger.`);
  return job;
}

// ---------- commands ----------

function printResults(results) {
  for (const { stage, problems, skipped } of results) {
    console.log(`${problems.length ? 'BLOCKED' : 'ok     '} ${stage}${skipped ? ' (nothing to do, this job does not need it)' : ''}`);
    for (const problem of problems) console.log(`        - ${problem}`);
  }
  return results.every((result) => !result.problems.length);
}

const COMMANDS = {
  new({ root, args: [id, say], flags }) {
    const dir = jobDir(root, id);
    const lang = flags.lang || 'en';
    if (!say?.trim()) throw new UserError('Say what you want in one sentence, in quotes.');
    if (!isDate(flags.due)) throw new UserError('Give a real due date: --due YYYY-MM-DD');
    if (!LANGS.includes(lang)) throw new UserError(`--lang must be one of: ${LANGS.join(', ')}`);
    if (existsSync(dir) || readLedger(root).has(id)) throw new UserError(`"${id}" already exists. Pick another id.`);
    mkdirSync(dir, { recursive: true });
    for (const file of FILES) {
      const template = readText(join(HERE, 'templates', lang, file));
      writeFileSync(join(dir, file), template.replaceAll('{{id}}', () => id)
        .replaceAll('{{say}}', () => say.trim()).replaceAll('{{due}}', () => flags.due));
    }
    record(root, { event: 'open', id, say: say.trim(), due: flags.due });
    console.log(`Opened ${id}. Next: fill in ${join(dir, 'ORDER.md')}, then run: node kit.mjs check ${id} order`);
    return 0;
  },

  check({ root, args: [id, stage = 'close'] }) {
    if (!STAGES.includes(stage)) throw new UserError(`The stage must be one of: ${STAGES.join(', ')}`);
    const job = load(root, id);
    const results = inspect(job, stage);
    const passed = printResults(results);
    if (results.some((r) => r.stage === 'delivery' && !r.problems.length)) {
      console.log(`fingerprint ${fingerprint(job)}  (the reviewer writes this after "Reviewed:")`);
    }
    return passed ? 0 : 1;
  },

  close({ root, args: [id] }) {
    const job = load(root, id);
    openJob(root, id);
    if (!printResults(inspect(job))) {
      console.log(`Not closed: ${id}`);
      return 1;
    }
    record(root, { event: 'close', id, fingerprint: fingerprint(job) });
    console.log(`Closed: ${id}`);
    return 0;
  },

  defer({ root, args: [id, due], flags }) {
    openJob(root, id);
    if (!isDate(due)) throw new UserError('Give a real new date: defer <id> YYYY-MM-DD --why "<reason>"');
    if (!flags.why?.trim()) throw new UserError('Moving a date needs a reason: --why "<reason>"');
    record(root, { event: 'defer', id, due, why: flags.why.trim() });
    console.log(`${id} is now due ${due}`);
    return 0;
  },

  drop({ root, args: [id], flags }) {
    openJob(root, id);
    if (!flags.why?.trim()) throw new UserError('Dropping a job needs a reason: --why "<reason>"');
    record(root, { event: 'drop', id, why: flags.why.trim() });
    console.log(`Dropped: ${id}`);
    return 0;
  },

  patrol({ root, flags }) {
    const now = new Date();
    const local = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
    const today = flags.today || local;
    if (!isDate(today)) throw new UserError('--today must be YYYY-MM-DD');
    const open = [...readLedger(root).values()].filter((job) => job.state === 'open')
      .sort((a, b) => a.due.localeCompare(b.due));
    let overdue = 0;
    for (const entry of open) {
      const late = entry.due < today;
      if (late) overdue += 1;
      let waiting;
      try {
        const stuck = inspect(load(root, entry.id)).find((result) => result.problems.length);
        waiting = stuck ? `stuck at ${stuck.stage}: ${stuck.problems[0]}` : 'every stage passes, ready to close';
      } catch (error) {
        if (!(error instanceof UserError)) throw error;
        waiting = error.message;
      }
      const moved = entry.deferred ? ` (moved ${entry.deferred}x)` : '';
      console.log(`${late ? 'OVERDUE' : 'open   '} ${entry.id}  due ${entry.due}${moved}  ${waiting}`);
    }
    console.log(`${open.length} open, ${overdue} overdue`);
    return overdue ? 1 : 0;
  },
};

export function main(argv) {
  const args = [];
  const flags = {};
  const known = ['root', 'due', 'lang', 'why', 'today'];
  try {
    for (let i = 0; i < argv.length; i += 1) {
      if (!argv[i].startsWith('--')) { args.push(argv[i]); continue; }
      const name = argv[i].slice(2);
      if (name === 'help') { console.log(USAGE); return 0; }
      if (!known.includes(name)) throw new UserError(`Unknown option --${name}`);
      if (argv[i + 1] === undefined) throw new UserError(`--${name} needs a value`);
      flags[name] = argv[i += 1];
    }
    const command = args.shift();
    if (!command || !Object.hasOwn(COMMANDS, command)) { console.log(USAGE); return command ? 2 : 0; }
    return COMMANDS[command]({ root: resolve(flags.root || '.'), args, flags });
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    console.error(error.message);
    return 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
