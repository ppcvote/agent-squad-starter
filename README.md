# Agent Squad Starter

Say one sentence, and see which step is still missing before you call the work done. This is a small set of files for running a few AI agents: a work order, a delivery, a review and a go-live sheet, plus a checker that refuses to close a job when a step was skipped.

繁體中文：[README.zh-TW.md](README.zh-TW.md)

> Status: v0.1. The process comes from how we work at Ultra Lab. The checker was written for this repo and is new, and nobody outside has reviewed it yet.

## What it stops

| What goes wrong | What the checker does |
|---|---|
| The agent only says "done, looks good" | Every condition in the order needs its own evidence line. Common empty phrases do not count. |
| It never tested something and does not say so | "Not tested" is a valid answer, and the job stays open. |
| The agent approves its own work | The reviewer and the worker cannot go by the same name. |
| The work changes after the review | The review carries a fingerprint of the order, the delivery and the evidence files. If any of them changes, the review no longer counts. |
| It goes live with no way back | Shipping needs a backup and a dry run. Closing needs someone to look at the live result. |
| It touches money, user data or a public promise | A person's name has to be on it. |
| A promise is quietly forgotten | Every job has a due date in a ledger. Moving the date needs a reason. |

## Try it

You need Node.js 18 or later. There is nothing to install, and the checker never calls a model or the network.

```
git clone https://github.com/ppcvote/agent-squad-starter
cd agent-squad-starter
node kit.mjs check holiday-notice --root examples/finished
node kit.mjs check holiday-notice --root examples/blocked
```

The first example passes every stage. The second is the same order with a lazy delivery, and it is blocked:

```
ok      order
BLOCKED delivery
        - [A1] says pass but shows no evidence
        - [A3] needs exactly one evidence line, found 0
        - evidence file not found: notice.txt; put one path after "file:" and any note after the next "|"
```

Both examples are made up.

## Run your first job

1. Open a job with your sentence:

   ```
   node kit.mjs new price-page "Our price page is out of date, fix it" --due 2027-01-15
   ```

2. Give the dispatcher prompt from [SQUAD.md](SQUAD.md) to an agent. It fills in `jobs/price-page/ORDER.md`.
3. Give the worker prompt to an agent. It does the work and fills in `DELIVERY.md`.
4. Open a new chat, give it the reviewer prompt, and let it fill in `REVIEW.md`.
5. If the order says `Ships: yes`, or it touches money, user data or a public promise, fill in `GOLIVE.md` yourself. Run `node kit.mjs check price-page ship` before you ship.
6. Run `node kit.mjs close price-page`. It closes the job, or tells you what is missing.

At any point, `node kit.mjs check price-page` shows where the job is stuck.

Your jobs live in `jobs/` and `ledger.jsonl`, and git ignores both, so they do not end up in a public fork by accident. The worker prompt saves results in `jobs/<id>/` too. Anything you save elsewhere in this folder is not ignored. To keep them somewhere else, add `--root <folder>` to any command.

## Commands

| Command | What it does |
|---|---|
| `new <id> "<sentence>" --due YYYY-MM-DD` | Opens a job. Add `--lang zh-TW` for Traditional Chinese templates. |
| `check <id> [stage]` | Checks up to a stage: `order`, `delivery`, `review`, `ship`, `close`. |
| `close <id>` | Closes the job if every stage passes. |
| `defer <id> YYYY-MM-DD --why "<reason>"` | Moves the due date in the ledger. |
| `drop <id> --why "<reason>"` | Gives the job up, on the record. |
| `patrol` | Lists open jobs and what each is stuck on. |

Exit codes: 0 is fine, 1 is blocked or overdue, 2 is a mistake in the command. Patrol goes by the date in the ledger, not the one in `ORDER.md`.

## Start small

You do not need all of it on day one. Start with the review: someone other than the worker looks before anything goes out. Add the ledger next. Several agents can come last.

If you only ask an AI for a draft now and then, and a mistake costs nothing, you do not need this.

## Limits

- The checker reads what is written down. It cannot tell whether the evidence is true, it only knows a short list of empty phrases, and it cannot tell whether the reviewer really was a separate chat, or whether "Approved by" is a real person. It makes skipping a step visible. It does not make lying impossible.
- It does not start or connect agents. You paste the prompts, or your own agent tool reads the files.
- It is slower than asking one agent once. Expect most work to go through at least two rounds.
- We have not tested the prompts across different models or agent products.
- It is a text file ledger for one person or a small group. Two people writing to it at the same moment is not handled.

## Where it comes from

We wrote up the process, with one day of real numbers and what went wrong: [One sentence in, finished work out](https://ultralab.tw/blog/ai-workflow-five-layers-2026) (Traditional Chinese).

Related: [ultralab-skills](https://github.com/ppcvote/ultralab-skills), rules for agents that check their own work, and the [agent-to-agent injection checklist](https://github.com/ppcvote/a2a-injection-checklist).

## Tests

```
npm test
```

## License

MIT. Made by [Ultra Lab](https://ultralab.tw).
