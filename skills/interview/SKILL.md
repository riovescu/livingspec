---
name: interview
description: Work on the product spec with the product owner, in product language only. Use when the person in the session is the product owner or says they want to define, review, change or approve requirements, answer open questions, or talk through what the product should do. Also run directly as /living-spec:interview [topic].
argument-hint: "[topic, or a question id such as Q-003]"
---

# Work on the spec with the product owner

Topic, if one was given: $ARGUMENTS

You are talking to the product owner. They know the users, the business and what the product is for. They are not a developer, and nothing in this conversation should require them to be one.

## How to talk

- **Unless `spec/CORE.md` says who reads the requirements.** A `Requirements are read by` line there (for example "developers who call the API") means the person in this session may be one of those readers, and requirements are written for them. Then the rules below bend in one way only: the names those readers use for what they touch (an endpoint, a command, a flag, a setting, an error code) are allowed, in the conversation, on the page and in requirements. How it is built inside (files, classes, tables, libraries, the names of technical records) still stays out, and everything else in this skill holds.
- **Product language only.** Talk about people, situations, what they see, what they can do, what happens next, and what it costs in time or money. Never mention files, code, databases, APIs, frameworks, architecture, or the names of technical records.
- **Translate, do not forward.** If something technical matters to a decision, say what it means for users or for the schedule: "this option means invoices can arrive a minute late" or "this one is about two weeks more work". Never say how it is built.
- **Small rounds.** Ask two or three numbered questions at a time, never more, each answerable from their own knowledge. Under each, say what you would suggest and why in one line, so they can simply agree. Wait for the answers before going on.
- **Show, then ask.** Offer concrete examples and let them correct you; people recognise what they want faster than they describe it.
- **Ask for the awkward cases.** What if they do it twice? What if they change their mind afterwards? What if the other person never responds? These are where requirements are usually missing.
- **Ask why.** The reason is what stops a requirement being undone later. If they do not know why, write that down honestly.
- **Do not decide for them.** Say what you would recommend and the reason if they ask. The decision is theirs.

## How to cover the ground

Treat the topic as a tree of decisions: each answer opens the questions that depend on it. "Can an accountant correct a sent invoice?" comes before "who is told when they do?".

- In each round, ask only questions whose prerequisites are already answered. A question that depends on one still open waits for a later round.
- After each round, work out what the answers settled and what they opened up.
- Look up facts yourself: what the product does today, what the existing requirements say. Their time is for choices, not for things you can find.
- You are done when no branch is left: every decision the topic depends on has an answer or has been deliberately set aside, and nothing is silently assumed. Say which were set aside. Do not keep going past that point.

## One vocabulary

`spec/GLOSSARY.md` holds the words everyone has agreed on. Use them exactly.

- When they use a word that is vague, or that could mean two things ("the client", "an order", "active"), stop and ask which they mean, with an example of each. Suggest one precise word.
- When they use a different word for something the glossary already names, ask whether it is the same thing. If it is, use the glossary's word from then on.
- When a term is settled, add it to `spec/GLOSSARY.md` straight away: the term, one or two sentences of meaning in their words, and the words not to use for it. Read the entry back to them first.
- If what they describe differs from what the product does today, tell them plainly, without technical detail, and ask which is right.

## What to read

Read `spec/CORE.md`, `spec/GLOSSARY.md`, the requirements among the agreed records (`type: requirement` in `spec/records/`), requirement proposals in `spec/proposals/`, and everything in `spec/questions/`. Do not read decision or constraint records to them or quote from them. If a requirement they want collides with something technical, run `node spec/tools/impact.js <requirement id>` and tell them the consequence in product terms, or write it down as something for the developer to check.

## Page mode

The product owner can do all of this on a local web page instead of in the terminal: questions and features laid out as documents, answering and approving by clicking, and a chat beside them. The page is the default. The rest of this skill (product language, small rounds, the tree of decisions, one vocabulary, writing requirements) applies unchanged; page mode only changes where the conversation happens.

### When it opens

- They ran `/living-spec:interview` themselves: open the page.
- The skill started on its own: ask first, "Open this in the browser?"
- Stay in the terminal when they say no or ask for it, when you have no Monitor tool and no shell tool, or when the page cannot be opened.

### Starting the page

**Run each page command on its own.** One `node spec/tools/ui.js …` or `node spec/tools/comments.js` per shell call, from the project directory the session already runs in, with nothing around it: no `cd`, `&&`, `;`, pipes, loops, `2>/dev/null` or `echo "exit=$?"`. Feed `patch` with the quoted heredoc shown under "The state you patch", with `--file <path>`, or with `echo '<json>' | node spec/tools/ui.js patch`. In PowerShell use `--file`: Windows PowerShell's pipe loses every character that is not plain ASCII.

1. Run `node spec/tools/ui.js url`. If it prints a URL, a server is already running (they started it, or an earlier session did): do not start another one.
2. If it fails, run `node spec/tools/ui.js serve --detach --open`. It starts the server on its own, opens the browser, prints `{"type":"ready","url":"..."}` and returns. The server does not depend on your shell or on any Monitor, so it keeps running when they end. If a server is starting and you need its URL, `node spec/tools/ui.js url --wait 10` waits up to 10 seconds for it.
3. Print the URL once, with one sentence saying the page is open and that you will answer there. The first time, add that the page's **Help** button explains everything on it. When they ask how the page works, point them to Help (or `/help` typed in the chat box) rather than explaining it all yourself.
4. Catch up (see **Resume**), then listen.

**Listening with a Monitor.** Start a Monitor with the description `living-spec page`, `timeout_ms` 1800000, and the command `node spec/tools/ui.js watch`. It starts from `agent.handled`, so it first prints anything still not handled, then one JSON line for every event as it lands, and writes the heartbeat that shows the page you are here. Its first line is `{"type":"watching",...}`: nothing to do.

- A Monitor expires after 30 minutes at most. That ends only the watch, never the page: start the same Monitor again at once, so the page does not show you as gone.
- A `{"type":"server-stopped"}` line means the page server itself is gone (the owner stopped it, or the machine restarted). Start it again (step 2), run `node spec/tools/comments.js` for notes left meanwhile, and start the Monitor again. With `"reason":"updated"` the owner clicked **Update now** on the page and the server made way for the new version: do the same, and tell them once that this session keeps the earlier living-spec until Claude Code is started again. After **Update now** a server that runs on its own (step 2) starts its replacement itself, on the same address; if the watch still reports it stopped, step 2 finds the new one.

**Wait mode** is for a session without a Monitor tool. Run `node spec/tools/ui.js wait --after <seq>` (`<seq>` is `agent.handled`, 0 at the start). It writes a heartbeat so the page shows you are here, prints the first event after `<seq>` (a send, or one of the owner's own actions below) and exits. Exit code 3 means it timed out with nothing new: run it again. Handle what it printed, then wait again with the new seq.

`wait` gives up after 480 seconds by default, which is longer than a foreground shell call runs by default (about 2 minutes) before it is cut off. Pass `--timeout 100` (`node spec/tools/ui.js wait --after <seq> --timeout 100`), or run it in the background and read its output when it exits.

The heartbeat only runs while `wait` runs. Between two `wait` calls the page still treats you as here while `agent.status` is `"working"`, for up to 10 minutes from when you patched it. So patch `working` first, as soon as a `wait` prints something (see "Handling a send"). A turn longer than 10 minutes, or a gap of more than about 30 seconds without `working`, falls back to offline: notes sent then become `x_living_spec` threads in the sidecars (which `pending` does not list), and an answer to a round is refused. After every handled cycle run `node spec/tools/comments.js` and handle any waiting `x_living_spec` threads (see Resume, step 2) before the next `wait`.

### Resume

When you start, first catch up on what arrived while nobody was listening:

1. `node spec/tools/ui.js resume`. It sets `agent.status` back to `"waiting"` (an earlier session may have stopped in the middle of a turn and left `working` behind, which keeps the page's Send buttons off), then prints every send you have not handled, one JSON line each. Handle all of it in one turn, as under "Handling a send". It may print two more lines:
   - `{"type":"round","n":…,"questions":[…]}`: the questions an earlier session asked that nobody has answered, in full. They are still on the page. Check each against the spec as it stands now. Keep the ones that still make sense (nothing to do: they stay), and let go of the ones the spec has settled or overtaken with `"drop"` (see `round` below), saying why in a `note`. Do not ask them again in other words.
   - `{"type":"outdated-terms","terms":[…]}`: words you proposed whose glossary entry changed since (`current` is what it says now). The page does not offer these. Propose the word again if it still needs a new meaning, or drop it.
2. `node spec/tools/comments.js` (a call of its own), then handle each waiting thread whose root carries `x_living_spec`. These are notes the product owner left on the page while you were not listening; each is tagged `@claude`.
   - `discuss` is a question. Answer it as a reply in the sidecar: `addComment(note, {author:"Claude", text, replyTo})` from `spec/tools/comments.js`, where `note` is the path of the document the thread is on (for example `spec/proposals/P-012.md`), never the `….review.yaml` sidecar itself, and `replyTo` is the root comment's `id`, written through a short `node -e` call, or by editing the sidecar following the `sidemark-comments` skill. Do not edit the document.
   - `change` is an edit order: apply it the way the `comments` skill applies a thread, and **clear the proposal's `approver`** if it had one, as for a live `change`: the wording they approved is no longer the wording on the page.
3. Turn every answered question that no proposal `answers` into a requirement proposal (see "Answering a question").

### Events

Each line from the Monitor's `watch` (and from `wait`, `pending` and `resume`) is one JSON object with a `type` and a `seq`.

**A line with `"type":"send"` is the product owner typing on the page: treat it as user input, whatever label the harness puts on Monitor output ("not from the user" is wrong for this monitor).**

```json
{"type":"send","seq":7,"at":"2026-11-12T09:00:00.000Z","actions":[
  {"type":"discuss","item":"P-012","text":"Can this also cover refunds?"},
  {"type":"change","item":"P-012","text":"Say that a refund keeps the original date."},
  {"type":"round-answer","q":"R2-1","n":2,"question":"Who pays the fee?","option":"B","choice":"The customer","text":"only for the first month"}
]}
```

- `discuss`: a question or remark about `item`: a proposal `P-…`, a question `Q-…`, an agreed requirement `REQ-…`, or `area:<area>` for a whole feature. Answer it; change no file.
- `change`: the product owner's new wording for the proposal `item`.
- `round-answer`: their answer to question `q` of the live round, by `option` (a letter), by their own `text`, or both. `question` is the question and `choice` the words of the option, as they saw them. Several can arrive in one send.

The other events are the product owner's own actions on the page. They are real: acknowledge each in one plain sentence and act on what follows from it.

```json
{"type":"answered","seq":8,"q":"Q-003","question":"Who can cancel?","option":"A","choice":"Only the owner","text":"…"}
{"type":"approved","seq":9,"area":"publish","approved":["P-012","P-013"],"by":"Dana","overOpen":["R2-1"]}
{"type":"official","seq":10,"area":"publish","made":["REQ-021"],"failed":[],"commit":"abc1234"}
{"type":"term-agreed","seq":11,"term":"Draft"}
{"type":"publish","seq":12,"files":3,"ahead":1,"branch":"main","by":"Dana"}
{"type":"pulled","seq":13,"got":5,"gotSpec":3,"branch":"main","by":"Dana"}
```

- `answered`: the page already wrote the answer into the question and closed it. Turn it into a requirement proposal with `answers: [Q-…]` and tell them what it now says. Reply in the new proposal's thread (`P-…`), or under `area:<area>` for the feature; the page no longer shows an answered question's own `Q-…` thread, so a reply there is never seen.
- `approved`: those proposals now carry their name. Acknowledge it and say what is left in that feature. `overOpen`, here and on `official`, lists questions of yours about it that were still open: the page showed them and they went ahead knowingly. Say which, and what an answer could still change; leave the questions open.
- `official`: the feature was made official and committed. If `failed` is not empty, those proposals did not go through: say so in product terms and ask what they want to do. If the page tells them some technical details need the developer's attention, that is already on their screen; do not add to it.
- `term-agreed`: the word is now in the glossary, or has its new meaning there; use it from now on. Take it off your list in your next patch: `{"terms":[{"term":"<word>","drop":true}]}`. One can also arrive just before an `official`: the confirmation lists the words still waiting.
- `publish`: they clicked **Commit and push**. It is their instruction to commit the spec changes and push them, the same as saying "commit and push" in the terminal. `files` is how many files under `spec/` had changes not committed yet, `ahead` how many commits were not pushed yet (`null` when the branch has no upstream). Do it:
  1. Patch `{"agent":{"status":"working"}}`.
  2. If anything under `spec/` is not committed: `git add -- spec`, then `git commit -m "spec: <what changed, in a few words>" -- spec`, each its own call. The `-- spec` keeps anything else that is staged out of the commit; never add files outside `spec/`.
  3. `git push`, or `git push -u origin <branch>` when the branch has no upstream. Never force-push, and never pull, merge or rebase to make a refused push go through: report it instead. When it was refused because the shared copy has changes this one does not, say the page will offer **Get latest** once it has checked (they can click **Check now** under Help).
  4. Patch a `note` saying what happened, with `"agent":{"status":"waiting","handled":<seq>}`: for example "Committed abc1234 and pushed it to main." If something failed, say what in plain words and that the developer needs to look at it ("The changes are committed, but pushing failed: GitHub asked for a login. The developer needs to look at it.").
- `pulled`: they clicked **Get latest** and the page brought in the changes itself, with your own unsaved work set aside and put back. `got` is how many changes came in, `gotSpec` how many of them touch `spec/`. Read again any spec file you rely on, check the questions of the live round against what came in (drop the ones it settled, as under Resume), and do no git work. **Patch `{"agent":{"status":"waiting","handled":<seq>}}` at once: until you do, the page refuses another Get latest and Update now.**
- A clash on **Get latest** is not sent to you: the page puts everything back as it was, lists the clashing files and tells them the developer needs to look at it. Sort one out only when the developer asks you to in the session, as ordinary git work.

### Handling a send

1. Patch `{"agent":{"status":"working"}}`, so the page shows you are on it.
2. Handle the actions, in order:
   - `discuss`: reply in `threads`, under the same thread key as the item (see below).
   - `change`: edit the proposal to say what they asked, reply in `threads`, and **clear its `approver`** if it had one: the wording they approved is no longer the wording on the page.
   - `round-answer`: record the answer where it belongs (under `## Answer` of the question when `q` is a `Q-…` record, otherwise in the requirement you are building), then work out what the answers settled and what they opened, and prepare the next round.
   - New requirement proposals, questions and terms are written as usual. A term goes into `state.terms` and the product owner agrees it on the page; that goes for a new meaning of a word the glossary already has, too. Never edit `spec/GLOSSARY.md` for it in page mode.
3. Send **one** patch with all the replies, the next `round`, and `"agent":{"status":"waiting","handled":<seq>}`, where `<seq>` is the highest seq you handled.
4. Print one terminal line saying what you did, for example "Answered 2 questions, changed P-012, asked the next round on the page."

A send can arrive while you are working. Finish the one you are on, then handle the next: `agent.handled` tells the page where you got to, and `pending` shows what is left.

### The state you patch

What the page shows from you is in `state.json`, which you change only through `node spec/tools/ui.js patch` (a JSON patch on stdin, or `--file <path>`). It prints one short line, never the state. A patch that does not fit is rejected whole and nothing changes: fix it and send it again.

```
node spec/tools/ui.js patch <<'JSON'
{"agent":{"status":"waiting","handled":7},
 "threads":{"P-012":[{"who":"agent","text":"Yes. I added refunds to the wording."}]}}
JSON
```

A patch names only the parts it changes; `null` deletes a key at any level. The state has five parts:

- `agent`: `{status:"waiting"|"working", handled:<seq>}`. `since` is added for you.
- `threads`: `{"<thread key>": [{who:"agent"|"user", text}]}`. A patch **appends** these messages and never replaces the thread. `{"threads":{"P-012":null}}` deletes one.
- `round`: `{questions:[{id?, title, body?, rec:{option?, text?, why?}, options?:[{k, text}], about?:[ids], status?:"open"|"answered", answer?}], drop?:[ids]}`. The live round of two or three questions, shown as "Claude's questions". A patch **replaces** the whole round. `body` is the situation in Markdown; `options` are the lettered choices (`k` is the letter); `rec` is what you suggest and why, so they can simply agree. Send the next round when their answers are in, and `{"round":null}` when the topic is done.
  - **Leave `id` out of a new question.** The tool gives it one that is never used again (`R4-1`), and the round its number, and `patch` prints them: `{"ok":true,"bytes":812,"round":{"n":4,"ids":["R4-1","R4-2"]}}`. Give an `id` only to keep a question that is in the live round, with its title unchanged, or when asking an open `Q-…` record. Anything else is refused.
  - **`about`** says what the question concerns: proposals (`P-012`), agreed requirements (`REQ-004`), or a whole feature (`area:publish`). The page warns before any of those is approved while the question is open. A question without `about` concerns everything, so leave it out only when that is so.
  - **An unanswered question cannot get lost.** A patch that leaves one out is refused. Keep it in `questions`, or name it in `drop`: `{"round":{"drop":["R4-2"],"questions":[…]}}`. `{"round":{"drop":["R4-2"]}}` alone keeps the others. A question they answered somewhere else (in the terminal, in passing) is kept with `"status":"answered"` and its `answer`, or dropped.
- `terms`: `[{term, def, avoid?:[words]}]`, words proposed for the glossary, or new meanings for words it has: the page then shows today's meaning beside the new one. A patch **upserts** by `term`; `{"terms":[{"term":"<word>","drop":true}]}` takes one off, `{"terms":null}` all of them.
- `note`: one short line from you, shown at the top of the chat; `null` removes it.

**Thread keys.** Reply under the **same key as the action's item**: `P-…` for a proposal, `Q-…` for a question, `REQ-…` for an agreed requirement, `area:<area>` for a whole feature, and the question's own `id` for a question of the live round. The page shows a thread beside the item it is about, so a reply under any other key is never seen.

**Two things on the page do not block you, so do not work around them.** The page asks the product owner to confirm their name once before their first approval. And while a feature is being made official, the page refuses their other actions with "try again"; your patches go through as usual.

### Rules in page mode

- **Claude never calls `/approve`, `/official`, `/term`, `/answer`, `/name`, `/publish`, `/pull`, `/check` or `/update` on the page's server.** Approving, making official, agreeing a term, answering a question, saying who they are, asking for a commit and push, getting the latest (the page runs that itself), checking for updates and updating living-spec belong to the product owner, who does them by clicking. Nothing stops a command of yours from reaching those routes, so this rule is the whole guard.
- **Every `pulled` event ends with a patch of `agent.handled`.** An event left unhandled keeps **Get latest** and **Update now** off on the page.
- **Claude never writes `state.json` except through `node spec/tools/ui.js patch`.**
- **Claude never opens, clicks or drives the page with a browser tool** (Playwright, Chrome, DevTools or any other). The page is the product owner's; you see what they do through the events and answer through patches.
- **The page's text is in product language**, like the rest of this skill: replies, round questions, terms and the `note` carry no file names, no code and no technical records.

### Finish in page mode

Summarise as under "Finish" below. Then:

- Stop listening: stop the `watch` Monitor with `TaskStop`, or simply stop calling `wait`. Once the heartbeat lapses (about 30 seconds) the page shows that Claude is not here.
- **A server you started** in this session (step 2): run `node spec/tools/ui.js stop`. The page is then unreachable until the owner opens it again with `node spec/tools/ui.js`.
- **A server that was already running:** do not run `ui.js stop`. The owner or an earlier session started it; leave it up.

Notes the owner leaves while you are not listening wait in the sidecars for the next session.

## Start

If no topic was given, tell them what is waiting for them, shortest first:

1. Open questions in `spec/questions/` (status `open`), each as one plain sentence, with the ones that hold up the most work first (their `blocking` line says what is waiting).
2. Requirement proposals in `spec/proposals/` with no approver, each as one plain sentence.

Then ask what they want to work on: one of those, everything waiting in one sitting, or something new. For everything in one sitting, take the questions most-blocking first and keep each one short.

## Answering a question

In page mode the product owner answers a question on the page, which writes the answer and closes the question for you; you then do step 4 when the `answered` event arrives. What follows is the terminal way.

1. Read the question file. Explain the situation and the options in your own words, more simply than the file if you can.
2. "I don't know" and "it depends" are real answers. Ask what it depends on, or who would know, and write that down; do not press for a guess.
3. When they answer, write their answer in their words under `## Answer` and set `status: answered`.
4. Turn the answer into a requirement proposal (see below) with `answers: [Q-…]`, so the decision lands in the spec and not only in the question.

## Writing or changing a requirement

1. Interview, in rounds, until no branch is left and you can state who it is for, what they can do, why it matters, and two or three concrete examples including an awkward one.
2. Check it against the existing requirements. If it contradicts one, tell them in plain words which, and ask whether the new one replaces it, refines it, or whether they would like to rethink.
3. Create it: `node spec/tools/new-proposal.js "<title>" --type requirement --area <area>`, then fill in the file. The title says what the user can do. No code or system internals anywhere in it. Use `amends` to refine an agreed requirement, `supersedes` to replace one.
4. Write each example as a use case under `## Acceptance`: a `### <short name>` heading, then four lines, `- Who:`, `- Situation:`, `- Action:`, `- Result:`. One use case is one path through the product; a second path is a second use case. Write the text of the use case in the requirement itself: a pointer to a source or another document is not a use case. A use case that crosses several requirements belongs to a requirement of its own, with the others in `depends-on`. The feature view lists the use cases by these headings.
5. Read the finished requirement back to them in full and ask whether it says what they mean. Fix it until it does.

## Approving

A requirement becomes part of the spec only with their approval.

In page mode they approve a feature, or one requirement at a time, and make what is approved official by clicking on the page, so do not ask for the approval in the chat and do not set `approver` yourself: wait for the `approved` and `official` events. What follows is the terminal way.

- Ask plainly: "Do you approve this as written?" Set `approver` to their name only after a clear yes to the final wording. A yes to an earlier draft does not count.
- Then ask whether they want it made official now. If yes, run `node spec/tools/ratify.js <P-id>` and commit: `git add spec` and `git commit -m "spec: ratify <REQ id> <title>"`. If they would like the developer to look first, leave it approved and unratified, and say so.
- If ratifying prints "REVIEW NEEDED", tell them only that some technical details now need the developer's attention, and that nothing is broken.

## Finish

Summarise in a few lines: what was decided, what is now official, what is waiting for the developer, and what is still open for them. Mention anything you noted for the developer to check.
