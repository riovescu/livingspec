---
name: ask
description: Write a question for the product owner when development hits something only they can decide - what users should experience, a business rule, a priority, a trade-off between scope and time. Use instead of the propose skill whenever the gap is about what the product should do and not about how it is built.
---

# Ask the product owner

The product owner is not a developer. A question they cannot understand gets a guess for an answer, or no answer. Your job is to turn a gap you found in the code into a decision they can make from what they know.

If `spec/CORE.md` has a `Requirements are read by` line, write for those readers instead: the names they use for what they touch (an endpoint, a command, a setting, an error code) may appear in the question. How it is built inside still may not, and the rest of this skill holds.

## Is this a question for them?

Ask it when the answer changes what a user sees or can do, what the business promises, or what gets built first. Examples: what happens to an order that was already paid, whether a manager can see other teams' data, whether a limit is 10 or 100.

Do not ask them about anything a user would never notice: how data is stored, which library, how a retry works, how code is organised. Those are yours and the developer's; use `living-spec:propose`.

When a technical choice has a visible consequence, the consequence is the question. "Queue or direct call?" is not for them. "Is it acceptable for an invoice to reach accounting up to a minute late, if in return none are ever lost?" is.

## Steps

1. Check `spec/questions/` and the requirements for an existing answer. Do not ask twice.

2. Create the file: `node spec/tools/new-question.js "<the question>" --area <area>`. Phrase the title as they would ask it themselves.

3. Fill it in. Use the terms in `spec/GLOSSARY.md` exactly, and no others for the same things.
   - `blocking`: one line on what is waiting for this answer, in plain words ("the invoice correction screen"). It decides the order they see questions in.
   - **Why we are asking**: one or two sentences on what came up and what their answer will be used for. A person answers better when they know what hangs on it.
   - **Situation**: what a user is doing when this comes up. Tell it as a short story about a person, not a description of the system.
   - **Options**: two or three real choices. For each: what the user sees and can do, and what it costs, in rough terms they can weigh (a day, a week, a month; what it delays). If one option is much cheaper, say so; cost is part of their decision.
   - **Recommendation**: only if there is a real preference, with the reason in their terms.
   - Leave **Answer** for them. The template already tells them a partial answer or "I don't know" is welcome; keep that line.

4. Read it once more as someone who has never seen the code. Remove every file name, technical term and abbreviation. If a sentence only makes sense to a developer, rewrite it or cut it.

5. Tell the user (the developer) which question you wrote and what work waits on it. Carry on with work that does not depend on the answer, and do not assume one.

## Rules

- One decision per question. Two decisions are two questions.
- If one question depends on the answer to another, say so in the later one ("only matters if Q-004 is answered yes") so they are not asked to decide something that may not arise.
- Ask the fewest questions that unblock the work. Several small questions about the same screen are usually one question.
- Never present an option you know cannot be built as if it were available.
- Do not answer on their behalf, and do not build against an unanswered question unless the developer tells you to in this session.
