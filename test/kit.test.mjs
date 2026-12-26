import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { main } from '../kit.mjs';

const REPO = dirname(dirname(fileURLToPath(import.meta.url)));
const temps = [];
after(() => temps.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function run(root, ...argv) {
  const lines = [];
  const { log, error } = console;
  console.log = console.error = (line) => lines.push(line);
  try {
    return { code: main([...argv, '--root', root]), out: lines.join('\n') };
  } finally {
    Object.assign(console, { log, error });
  }
}

function emptyRoot() {
  const root = mkdtempSync(join(tmpdir(), 'squad-kit-'));
  temps.push(root);
  return root;
}

const file = (root, name) => join(root, 'jobs', 'demo', name);
const change = (root, name, from, to) => {
  const before = readFileSync(file(root, name), 'utf8');
  assert.ok(before.includes(from), `${name} should contain: ${from}`);
  writeFileSync(file(root, name), before.replace(from, () => to));
};
const review = (root) => {
  const print = run(root, 'check', 'demo', 'delivery').out.match(/fingerprint (\w{12})/)[1];
  writeFileSync(file(root, 'REVIEW.md'),
    `Reviewer: chat B\nReviewed: ${print}\nVerdict: pass\n\n## Checked\n\nOpened note.txt\n\n## Findings\n\nnone\n`);
};

// A small job that passes every stage. Each test below breaks one thing.
function goodJob() {
  const root = emptyRoot();
  assert.equal(run(root, 'new', 'demo', 'Write the note', '--due', '2030-01-05').code, 0);
  writeFileSync(join(root, 'note.txt'), 'Closed on Monday\n');
  writeFileSync(file(root, 'ORDER.md'), 'Worker: chat A\nDue: 2030-01-05\nTouches: a public promise\nShips: yes\n\n'
    + '## Goal\n\nA note.\n\n## Why\n\nPeople ask.\n\n## Done when\n\n- [A1] It names the day | read note.txt\n\n## Off limits\n\nnone\n');
  writeFileSync(file(root, 'DELIVERY.md'), 'Worker: chat A\n\n## Result\n\nThe note is written.\n\n'
    + '## Evidence\n\n- [A1] pass | file: note.txt | line 1 names Monday\n\n## Not done\n\nnone\n\n## Assumed\n\nnone\n');
  writeFileSync(file(root, 'GOLIVE.md'), 'Backup: old-note.txt\nDry run: printed one copy\nApproved by: Ann, 2030-01-04\nRead back: the door shows it\n');
  review(root);
  return root;
}

function blocked(root, stage, reason) {
  const { code, out } = run(root, 'check', 'demo');
  assert.equal(code, 1, out);
  assert.match(out, new RegExp(`BLOCKED ${stage}`));
  assert.match(out, reason);
}

test('a complete job passes every stage and closes once', () => {
  const root = goodJob();
  assert.equal(run(root, 'check', 'demo').code, 0);
  assert.equal(run(root, 'close', 'demo').code, 0);
  assert.match(readFileSync(join(root, 'ledger.jsonl'), 'utf8'), /"event":"close"/);
  assert.equal(run(root, 'close', 'demo').code, 2);
});

for (const lang of ['en', 'zh-TW']) {
  test(`fresh ${lang} templates are readable by the parser and blocked until filled in`, () => {
    const root = emptyRoot();
    run(root, 'new', 'demo', 'Cost is $& and $1', '--due', '2030-01-05', '--lang', lang);
    blocked(root, 'order', /still to fill in/);
    assert.ok(readFileSync(file(root, 'ORDER.md'), 'utf8').includes('Cost is $& and $1'));
    for (const name of ['ORDER.md', 'DELIVERY.md', 'REVIEW.md']) {
      const text = readFileSync(file(root, name), 'utf8');
      writeFileSync(file(root, name), text.replace(/<!--[\s\S]*?-->/g, '').replace(/\[\[[^\]]*\]\]/g, 'none'));
    }
    const { out } = run(root, 'check', 'demo');
    assert.doesNotMatch(out, /missing or empty/);
    assert.doesNotMatch(out, /still to fill in/);
  });
}

test('an order needs a way to check each condition', () => {
  const root = goodJob();
  change(root, 'ORDER.md', ' | read note.txt', '');
  blocked(root, 'order', /a way to check it/);
});

test('pass without evidence is refused', () => {
  const root = goodJob();
  change(root, 'DELIVERY.md', 'file: note.txt | line 1 names Monday', 'looks good');
  blocked(root, 'delivery', /shows no evidence/);
});

test('not tested does not count as a pass', () => {
  const root = goodJob();
  change(root, 'DELIVERY.md', '[A1] pass', '[A1] not tested');
  blocked(root, 'delivery', /not finished/);
});

test('a condition nobody answered is refused', () => {
  const root = goodJob();
  change(root, 'ORDER.md', '- [A1]', '- [A2] It names the hour | read note.txt\n- [A1]');
  blocked(root, 'delivery', /\[A2\] needs exactly one evidence line/);
});

test('evidence that points at a missing file is refused', () => {
  const root = goodJob();
  change(root, 'DELIVERY.md', 'file: note.txt', 'file: other.txt');
  blocked(root, 'delivery', /evidence file not found/);
});

test('the worker cannot review their own delivery', () => {
  const root = goodJob();
  change(root, 'REVIEW.md', 'Reviewer: chat B', 'Reviewer: Chat A');
  blocked(root, 'review', /cannot review their own/);
});

test('editing an evidence file after the review makes the review out of date', () => {
  const root = goodJob();
  writeFileSync(join(root, 'note.txt'), 'Closed on Tuesday\n');
  blocked(root, 'review', /review it again/);
});

test('Windows line endings do not change the fingerprint', () => {
  const root = goodJob();
  writeFileSync(join(root, 'note.txt'), 'Closed on Monday\r\n');
  assert.equal(run(root, 'check', 'demo').code, 0);
});

test('a returned review blocks, and pass cannot hide a P1', () => {
  const root = goodJob();
  change(root, 'REVIEW.md', 'none', '- [P1] note.txt | wrong day | fix it');
  blocked(root, 'review', /still open/);
  change(root, 'REVIEW.md', 'Verdict: pass', 'Verdict: return');
  blocked(root, 'review', /returned it/);
});

test('shipping needs a backup, a dry run and a person', () => {
  const root = goodJob();
  change(root, 'GOLIVE.md', 'Backup: old-note.txt', 'Backup:');
  blocked(root, 'ship', /"backup:"/);
  change(root, 'GOLIVE.md', 'Backup:', 'Backup: old-note.txt');
  change(root, 'GOLIVE.md', 'Ann, 2030-01-04', 'chat A, 2030-01-04');
  blocked(root, 'ship', /cannot be the worker/);
  change(root, 'GOLIVE.md', 'chat A, 2030-01-04', '');
  blocked(root, 'ship', /needs a person/);
});

test('a job can ship before the read back, but cannot close', () => {
  const root = goodJob();
  change(root, 'GOLIVE.md', 'Read back: the door shows it', 'Read back:');
  assert.equal(run(root, 'check', 'demo', 'ship').code, 0);
  assert.equal(run(root, 'close', 'demo').code, 1);
});

test('patrol reports overdue work, and moving a date needs a reason', () => {
  const root = goodJob();
  assert.equal(run(root, 'patrol', '--today', '2030-01-05').code, 0);
  const late = run(root, 'patrol', '--today', '2030-01-06');
  assert.equal(late.code, 1);
  assert.match(late.out, /OVERDUE demo/);
  assert.equal(run(root, 'defer', 'demo', '2030-01-09').code, 2);
  assert.equal(run(root, 'defer', 'demo', '2030-01-09', '--why', 'waiting for the printer').code, 0);
  assert.match(run(root, 'patrol', '--today', '2030-01-06').out, /moved 1x/);
  assert.equal(run(root, 'drop', 'demo', '--why', 'not needed').code, 0);
  assert.match(run(root, 'patrol', '--today', '2031-01-01').out, /0 open, 0 overdue/);
});

test('a line the parser cannot read blocks instead of disappearing', () => {
  for (const line of ['- P1: wrong day', '- [p1] wrong day', '1. [P1] wrong day', '- **[P1]** wrong day', '【P1】wrong day', '[P0] wrong day']) {
    const root = goodJob();
    change(root, 'REVIEW.md', 'none', line);
    blocked(root, 'review', /cannot read this line/);
  }
  for (const line of ['- A2 names the hour | read it', '- [a2] names the hour | read it', '- [ ] names the hour']) {
    const root = goodJob();
    change(root, 'ORDER.md', '- [A1]', `${line}\n- [A1]`);
    blocked(root, 'order', /cannot read this line/);
  }
});

test('a repeated heading cannot hide the first one', () => {
  const root = goodJob();
  change(root, 'REVIEW.md', 'none', '- [P1] note.txt | wrong day | fix it\n\n## Findings\n\nnone');
  blocked(root, 'review', /still open/);
});

test('empty phrases are not evidence, in either language', () => {
  for (const phrase of ['done, looks good', 'Looks good to me', '做好了，看起來沒問題', '看起來沒問題', '✅', 'none', '還沒']) {
    const root = goodJob();
    change(root, 'DELIVERY.md', 'file: note.txt | line 1 names Monday', phrase);
    blocked(root, 'delivery', /shows no evidence/);
  }
});

test('"none" and "not yet" are not go-live answers', () => {
  for (const [field, was] of [['Backup', 'old-note.txt'], ['Dry run', 'printed one copy'], ['Approved by', 'Ann, 2030-01-04']]) {
    for (const answer of ['none', 'not yet', 'not tested', 'TBD', '無', '還沒', '待確認']) {
      const root = goodJob();
      change(root, 'GOLIVE.md', `${field}: ${was}`, `${field}: ${answer}`);
      blocked(root, 'ship', /has not happened|needs a person/);
    }
  }
  const root = goodJob();
  change(root, 'GOLIVE.md', 'Read back: the door shows it', 'Read back: 還沒看');
  blocked(root, 'close', /has not happened/);
});

test('the same name in another spelling is still the same name', () => {
  for (const name of ['chat A、2030-01-04', 'chat A 2030-01-04', 'chat A（執行）', 'chat B (reviewer)']) {
    const root = goodJob();
    change(root, 'GOLIVE.md', 'Ann, 2030-01-04', name);
    blocked(root, 'ship', /cannot be the worker/);
  }
  const root = goodJob();
  change(root, 'REVIEW.md', 'Reviewer: chat B', 'Reviewer: chat A (reviewer)');
  blocked(root, 'review', /cannot review their own/);
});

test('file evidence is found in every common spelling', () => {
  for (const spelling of ['file：note.txt', '`file: note.txt`', 'File: `note.txt`']) {
    const root = goodJob();
    change(root, 'DELIVERY.md', 'file: note.txt', spelling);
    review(root);
    assert.equal(run(root, 'check', 'demo').code, 0, spelling);
    writeFileSync(join(root, 'note.txt'), 'Closed on Tuesday\n');
    blocked(root, 'review', /review it again/);
    change(root, 'DELIVERY.md', 'note.txt', 'other.txt');
    blocked(root, 'delivery', /evidence file not found/);
  }
});

test('full-width punctuation and natural answers are accepted', () => {
  const root = goodJob();
  change(root, 'ORDER.md', ' | read note.txt', '｜read note.txt');
  change(root, 'ORDER.md', 'Worker: chat A', 'Worker：chat A');
  change(root, 'GOLIVE.md', 'Dry run: printed one copy', 'Dry run：印了一張，沒有錯字');
  change(root, 'REVIEW.md', 'none', '- 無');
  const print = run(root, 'check', 'demo', 'delivery').out.match(/fingerprint (\w{12})/)[1];
  writeFileSync(file(root, 'REVIEW.md'), readFileSync(file(root, 'REVIEW.md'), 'utf8').replace(/Reviewed: \w+/, `Reviewed: ${print}`));
  assert.equal(run(root, 'check', 'demo').code, 0, run(root, 'check', 'demo').out);
  for (const nothing of ['都沒有', 'none.', 'N/A']) {
    const quiet = goodJob();
    change(quiet, 'ORDER.md', 'Touches: a public promise', `Touches: ${nothing}`);
    change(quiet, 'ORDER.md', 'Ships: yes', 'Ships: no');
    review(quiet);
    rmSync(file(quiet, 'GOLIVE.md'));
    assert.match(run(quiet, 'check', 'demo').out, /ok      ship \(nothing to do/);
    assert.equal(run(quiet, 'check', 'demo').code, 0, nothing);
  }
});

test('real observations that start with a negative are not mistaken for "not yet"', () => {
  for (const [field, was, answer] of [
    ['Read back', 'the door shows it', '沒看到舊價格，新價顯示 990'],
    ['Dry run', 'printed one copy', '沒跑出任何錯誤，預覽頁顯示 990'],
    ['Backup', 'old-note.txt', '尚未公開的新頁，刪掉即可'],
    ['Backup', 'old-note.txt', '沒有備份需求，新頁面刪掉就好'],
    ['Backup', 'old-note.txt', 'No old version, delete the page to undo'],
  ]) {
    const root = goodJob();
    change(root, 'GOLIVE.md', `${field}: ${was}`, `${field}: ${answer}`);
    assert.equal(run(root, 'check', 'demo').code, 0, answer);
  }
  for (const proof of ['沒有看到錯字', 'ran if [[ -f note.txt ]] and it was true', 'the page no longer shows {{price}}']) {
    const root = goodJob();
    change(root, 'DELIVERY.md', 'file: note.txt | line 1 names Monday', proof);
    review(root);
    assert.equal(run(root, 'check', 'demo').code, 0, proof);
  }
});

test('one model in two labelled chats counts as two reviewers', () => {
  for (const [worker, reviewer, code] of [
    ['Claude (chat A)', 'Claude (chat B)', 0], ['Claude（對話 A）', 'Claude（對話 B）', 0],
    ['ChatGPT (chat A)', 'ChatGPT (chat B)', 0], ['Claude (chat A)', 'Claude, chat a', 1], ['Claude', 'Claude (chat B)', 1],
  ]) {
    const root = goodJob();
    change(root, 'ORDER.md', 'Worker: chat A', `Worker: ${worker}`);
    change(root, 'DELIVERY.md', 'Worker: chat A', `Worker: ${worker}`);
    review(root);
    change(root, 'REVIEW.md', 'Reviewer: chat B', `Reviewer: ${reviewer}`);
    assert.equal(run(root, 'check', 'demo').code, code, `${worker} / ${reviewer}`);
  }
});

test('bad input is refused before anything is written', () => {
  const root = emptyRoot();
  for (const argv of [
    ['new', '../escape', 'x', '--due', '2030-01-05'],
    ['new', 'demo', 'x', '--due', '2030-02-30'],
    ['new', 'demo', 'x', '--due', '2030-01-05', '--lang', 'fr'],
    ['check', 'missing'],
    ['toString'],
  ]) assert.equal(run(root, ...argv).code, 2, argv.join(' '));
  assert.match(run(root, 'patrol').out, /0 open/);
});

test('the bundled examples behave the way the README says', () => {
  const root = emptyRoot();
  cpSync(join(REPO, 'examples'), root, { recursive: true });
  assert.equal(run(join(root, 'finished'), 'check', 'holiday-notice').code, 0);
  const returned = run(join(root, 'blocked'), 'check', 'holiday-notice');
  assert.equal(returned.code, 1);
  assert.match(returned.out, /BLOCKED delivery/);
});
