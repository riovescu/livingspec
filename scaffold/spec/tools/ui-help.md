How to work on the product spec in this page: answering questions, talking to Claude, approving features and making them official.

## What this page is

The product spec is a set of short requirements, each one saying what the product should do in words everyone agrees on. This page is where you, the product owner, look after them. You can:

- answer the open questions that hold work up
- talk to Claude about a feature, a requirement or a question
- ask for a requirement to be worded differently
- approve a feature and make it official

The page runs on your own computer only. Nobody else can open it, and it needs the link it was started with. Nothing you do here is published anywhere.

## The three parts of the screen

- **On the left** is the list of everything there is to look at. **Waiting for you** has the questions only you can answer and, when Claude is here, **Claude's questions**. **Features** has named changes with their own ids, owners and linked work. **Areas** has each part of the product with its new and agreed requirements. **Browse** has all agreed requirements and the glossary, and the box at the top finds anything by its id. **Done** has what was made official in the last two weeks.
- **In the middle** is what you picked: a question, a feature with its requirements, or Claude's questions.
- **On the right** is the chat with Claude, about what you picked.

At the top right you can see whether Claude is here (see "Is Claude here?" below). The **Help** button next to it opens this guide.

## Finding and browsing

- **Find by id or title** (top left) looks through named features, requirements, questions, technical decisions and what is still proposed. Type an id (`F-REPORT-EXPORT`, `REQ-009`, `req 9`, or just `9`) or words from a title. Enter opens the first one found; Escape brings the list back.
- **Requirements**, under **Browse**, lists everything agreed. **Built** (or **Ready to try**, with a preview site) shows only what your developer has marked as built; **Not built** (or **Not ready yet**) shows the rest. A requirement reworded after it was built counts as not built until it is marked again.
- **Glossary**, under **Browse**, lists the agreed words, what each means and which words to avoid. Type in the box to narrow the list.

Technical decisions belong to your developer: you can read one you look up, but not change or discuss it here. Requirements that were replaced can be read too, and say what replaced them.

## Answering a question

Pick a question under **Waiting for you**. It explains the situation and often offers a few choices.

1. Pick a choice, or write your answer in your own words, or both.
2. Press **Save answer**.

Your answer is saved at once, even when Claude is not here. Claude then turns it into a requirement for you to approve: straight away when Claude is here, otherwise in the next session.

## Claude's questions

When you work with Claude live, Claude asks a few questions at a time, under **Claude's questions**. Each one says what Claude suggests and why, so you can simply agree.

1. Answer what you can: pick a choice, write your own words, or both.
2. Press **Send to Claude** once, for all of them together.

Claude reads your answers, works out what they settle, and asks the next few. These questions can only be answered while Claude is here. The ones you have not answered stay until you do, also when Claude or the page is started again. If a question changed while you were answering, the page says so and keeps what you wrote: look at it again and send.

## Reading a named feature

Pick a feature under **Features**. It shows the owner and product owner, linked requirements and decisions, proposals that are not agreed, questions and work items. An open linked question is a blocker; an answered question is kept visible but no longer blocks. Missing or replaced references are shown as warnings.

This is a read-only coordination view, not another spec. Follow a requirement or an open question to its normal page to read, discuss or answer it. Work-item links open your tracker; their status is not copied here. The developer creates and edits the metadata in `spec/features/<F-id>.json`, as described in `spec/README.md`.

## Reading requirements by area

Pick an area under **Areas**. Its new requirements come first, then the ones already agreed. The existing Approve feature buttons act on this area grouping, not on the named feature metadata.

- **Read in full** opens the whole requirement; **Show less** closes it again.
- A requirement marked **still being written** cannot be approved yet.
- A box at the top lists any open question that holds the feature up. Answer it first (**Answer it** takes you there).

## Talking to Claude

Write in the box at the bottom of the chat and press **Send** (or Ctrl+Enter).

- **About** chooses what your message is about: the whole feature, or one of its requirements. **Discuss** on a requirement picks it for you.
- Your message appears in the chat at once. Claude answers in the same place.
- While Claude has your message, the top of the page and the chat show a turning circle with **Claude has your message…**, then **Claude is working on it…**. When Claude's answer arrives, the circle goes away. Until then the page is read-only: you can keep reading and move between features and questions, but every button and text box is off, so nothing new can be sent or changed while Claude is on your message. If Claude gives no sign for 10 minutes, the page lets go by itself.
- If Claude is not here, your message is kept as a **note** on that requirement, and Claude picks it up next time. Notes are listed under **Notes** in the chat.

Typing `/help` in the chat box and pressing Enter (or **Send**) opens this guide instead of sending anything.

## Changing the wording

If a requirement does not say what you mean:

1. Press **Change wording** on it.
2. Say what it should say, in your own words.
3. Press **Send to Claude**.

Claude rewrites the requirement and tells you in the chat. If you had already approved it, your approval is taken off: what you approved is no longer what it says, so you approve the new wording again.

## Agreeing a word

Sometimes Claude proposes a word for the shared vocabulary, so that everyone means the same thing by it. The proposed words are listed under the chat, with what they mean and which words to avoid. Press **Agree term** to add one to the vocabulary. A word marked **new meaning** is in the vocabulary already: the page shows what it means today and what Claude proposes, and agreeing replaces the one with the other.

## Approving and making official

You can approve one requirement at a time, or a whole feature at once.

- **Approve** on a requirement puts your name on that one only, as it is written now.
- **Approve feature**, at the bottom, puts your name on all of the feature's new requirements.
- **Approve and make official**, at the bottom, approves them all and, once you confirm, makes them official in one step.
- **Make approved official** appears when only some are approved. It makes just those official, once you confirm, and leaves the others as they are, for later.

You can approve now and make official later.

The first time you approve, the page asks for your name, once. **Change** next to "You approve as …" corrects it later.

If Claude still has a question open about what you are approving, the page shows it first: the answer may change what you are approving. **Go to Claude's questions** takes you to it, and **Approve anyway** goes on without an answer.

**Making official** adds the approved requirements to the agreed spec and saves them in the project history. When words are waiting to be agreed, the confirmation lists them, ticked: the ticked ones are agreed and saved along with it, and the ones you untick keep waiting. It is the only button on this page that saves anything there; everything else (answers, approvals, notes, words) stays as unsaved changes for your developer to take in.

When something stops a feature from being approved, the reason is written next to the buttons. An open question about the feature holds up all of its requirements, so their **Approve** buttons stay off until you answer it. A requirement that is still being written cannot be approved yet, but the others in the feature can.

## What happens after you approve

Approving by itself does not change the agreed spec. It puts your name on a requirement as it is written now, and the requirement waits as "approved, not yet official". This is what follows:

1. **You make it official.** Press **Make approved official** or **Approve and make official**. The requirement joins the agreed spec, the question it answered is closed, and the change is saved in the project history. You can wait with this step if you would like your developer to read the requirement first.
2. **Some technical details may need your developer.** When the new requirement replaces an older one, the technical records that rested on the older one have to be looked at again. The page tells you when this is so. Nothing is broken, and it is your developer's part: pass it on.
3. **You share it.** Making official saves the change on this computer only. Press **Commit and push** so your team gets it (see "Saving your changes to git" below). The project history is also the real record of who approved what; your name on a requirement only shows what you meant.
4. **Your developer builds it.** This page does not plan or start any building. Your developer takes the agreed requirements and builds against them with Claude. How it is built is the developer's decision. When a technical choice would change what a user sees, it comes back to you as a question or a new requirement to approve. The work is done when it has been merged.
5. **The work is checked against the spec.** Before the work is handed in, your developer has Claude compare it with the agreed requirements: anything that goes against one, and anything decided in the code that no requirement covers, is reported.
6. **You try it.** Once the work is merged and on the preview site, the requirement shows **ready to try** and a **Try it on preview** button. A project with no preview site shows **built** and the date instead, with what built means for that project when your developer has written it down.

A requirement you made official appears under **Done** for two weeks. To change it later, ask Claude in the chat: the change comes to you as a new requirement to approve, and the agreed one stays as it is until you make the new one official. Changing an agreed requirement takes it off "ready to try" until the new wording has been built.

## Setting the preview address

This part is for your developer. The **Try it on preview** button needs to know where the preview site is. In `spec/CORE.md`, add or edit the `- **Preview site**:` line and put the address after it, for example `- **Preview site**: https://preview.example.com`. Until there is an address, a finished requirement shows **built** and the date, without the button. A project that has no preview site can say what built means for it on a `- **Built means**:` line in the same file, for example `- **Built means**: released in a tagged version`; the page shows those words beside the date.

## Saving your changes to git

Answers, approvals, new wording and notes are saved in the project's files as soon as you make them, but they are not yet in the project's history (git), and your team does not have them yet. Making a feature official saves it in the history, but does not share it either.

When there is something to save or share, a **Commit and push** button appears at the top right. Click it, check what it says (how many files, and which branch), and click **Yes, commit and push**. Claude saves the spec changes in the history and sends them to the shared copy. While Claude is on it the button says **Committing…**; when Claude is done, it says in the chat what happened.

Only changes to the spec are included, never other work in the project. The button needs Claude to be here. If sending fails, for example because a login is needed, Claude says so in the chat and the developer has to look at it.

## Getting the latest

When someone else has shared spec changes (or other work in the project) that you do not have yet, a **Get latest** button appears at the top right. Click it, check what it says (how many spec changes, and which branch), and click **Yes, get latest**. The page does the rest by itself, with or without Claude. While it works, the button says **Getting…** and a banner shows each step as it happens: checking the shared copy, setting your unsaved changes aside, bringing in the new work, putting your changes back. You can read, but nothing can be changed until it is done. When it is, the banner says how many changes you got, and, when there were unsaved changes of yours to set aside, that they are back in place.

Your own work is carried across: anything you have changed and not shared yet, in the spec or elsewhere in the project, is set aside while the new work comes in and put back afterwards. Nothing of yours is lost. When your changes are set aside and put back, the project's own settings may normalise the line endings of your files.

While there is something to get, **Commit and push** stays off: get the latest first, then share your own changes. **Commit and push** still needs Claude to be here. **Get latest** and **Update now** wait while Claude is working on something or has something from you it has not dealt with yet; the page says so, and you click again when Claude is done.

If your changes clash with the new work, for example because you and someone else changed the same requirement, nothing is changed: everything is put back as it was, and a red banner lists the files that clash. Ask your developer to look at it; with Claude in the project, the developer can ask Claude to combine the two.

A green banner means you have the latest. A red banner always means it did not happen: it says why, and unless it says otherwise, nothing was changed and your own work is safe. Click **Close** to hide it.

## Is everything up to date?

The page checks by itself when it opens and every 10 minutes. At the top of this Help page, **Up to date?** says when it last checked, whether there are spec changes to get, and whether this computer has the latest living-spec. Click **Check now** to check again straight away. If the page could not check, for example because there is no internet, it says so there; nothing else changes.

## Updating living-spec

There are two things that can fall behind: **living-spec on this computer** (the plugin Claude Code uses) and **the project's spec tools** (the copy of living-spec's scripts inside the project, in `spec/tools`, which is what runs this page). The version in the page header is the one on this computer.

When a newer living-spec is out, or the two are at different versions, a notice at the top of the page says so and offers **Update now**. Click it and wait; the button says **Updating…** meanwhile. The page then does all of this by itself, with or without Claude:

1. It updates living-spec on this computer.
2. It updates the project's spec tools to match.
3. It starts itself again and opens again on the new version. What you typed is kept.

Nothing in your spec changes: no question, requirement or answer is touched. The updated spec tools count as changes in the project, so **Commit and push** shares them with everyone else, and they then get them with **Get latest** instead of updating the project again.

What the notice can say afterwards:

- **Updated to living-spec …**: done. If Claude is in the session, it keeps using the earlier version until Claude Code is closed and started again.
- **The shared copy has changes this copy does not have yet**: click **Get latest** first, then **Update now** again. Often someone else has already updated the project, and getting the latest is all that is needed. The update never writes over a copy that is behind.
- **Claude is working on something you sent**: wait until Claude is done, then click **Update now** again.
- **Anything else** (Claude Code was not found, no internet, a login is needed): the notice says why and nothing was changed. Update by hand as described below, or pass the message on to your developer.

**Close** hides the notice without updating; it comes back only when something new is out.

## Updating by hand

Use this when **Update now** does not work, or when you prefer to do it yourself. Type the commands in a terminal opened in the project folder, in this order. Each step is safe to repeat.

**1. Get the latest project files.** This is what **Get latest** does.

- `git status`

If it lists files under `spec/` as changed, save your own changes in the history first:

- `git add spec`
- `git commit -m "spec: my changes"`

Then bring in what the shared copy has:

- `git pull --rebase`

If it stops and talks about a conflict, type `git rebase --abort`. Your changes are back as they were and nothing is lost; ask your developer to look at it.

**2. Update living-spec on this computer.** First look up its full name:

- `claude plugin list`

It shows a line such as `living-spec@some-name`. The part after `@` is where living-spec comes from. Use both in the next two commands:

- `claude plugin marketplace update some-name`
- `claude plugin update living-spec@some-name`

If the second one says living-spec is not installed for you, it is installed for this project only: add `--scope project` to it. Then close Claude Code and start it again, so it uses the new version.

**3. Update the project's spec tools.** Only needed when the notice still says the project's spec tools are older, which is not the case when step 1 already brought them in. Start Claude Code in the project and type:

- `/living-spec:init`

It replaces only living-spec's own files in the project and leaves your spec alone. If it says this copy is behind the shared copy, do step 1 again and then run it again.

**4. Start the page again**, so it runs the new version:

- `node spec/tools/ui.js stop`
- `node spec/tools/ui.js`

**5. Share the update.** If step 3 changed anything, click **Commit and push** on the page, or ask Claude to commit and push the spec tools. Everyone else then only needs step 1.

To check that it worked, open Help and click **Check now**: it should say **plugin … (latest)** and the notice should be gone.

## Is Claude here?

The top right of the page tells you:

- **Claude is listening** (green dot): Claude is in a session with you and answers in the chat.
- **Claude has your message…** / **Claude is working on it…** (turning circle): Claude is on something you sent.
- **Claude isn't here** (orange dot): no Claude session is open. You can still answer questions, approve, make official, agree words and leave notes, but not commit and push. Notes wait for the next session; Claude's questions cannot be answered until Claude is back.

To work with Claude live, ask your developer to start Claude in the project and run `/living-spec:interview`.

## When something goes wrong

- **Lost the connection to the page server**: the page has stopped. What you typed is kept. Start it again with `node spec/tools/ui.js` in the project folder.
- **The page server was started again**: open the page again from the new link (`node spec/tools/ui.js` opens it). What you typed is kept.
- **Making a feature official…** at the top: wait a few seconds. While this runs, other buttons ask you to try again.
- **Something went wrong on the page server**: what you typed is kept. Ask your developer to look at it.
- **Getting the latest stopped half-way** (a red banner with this title): something else changed your project while the new work was coming in, or a step could not be undone safely, so the page stopped rather than write over anyone's work. Your changes are not lost: when some were set aside, the banner names where they are kept. Ask your developer to look at it. The page refuses **Get latest** again until the developer has dealt with it, and shows the banner again if you reload the page.
- **Getting the latest stops half-way every time**: ask your developer to look at it: the project's line-ending settings need tidying.
- **Getting the latest failed and says a file is kept to itself**: the shared copy now has a file that this copy deliberately keeps out of the shared work. Nothing was changed. Ask your developer to look at it.
- **Update now did not work**: the notice says why, and nothing was changed. See **Updating by hand** above.
- **The page did not open again after an update**: wait a few seconds, then run `node spec/tools/ui.js` in the project folder. What you typed is kept.

## Opening and closing the page

- `node spec/tools/ui.js` (in the project folder) opens the page, starting it if it is not running.
- `node spec/tools/ui.js help` opens this guide.
- `node spec/tools/ui.js url` prints the page's link, and `node spec/tools/ui.js stop` stops it.

Closing the browser tab does not lose anything: what you typed and did is kept for when you open the page again.
