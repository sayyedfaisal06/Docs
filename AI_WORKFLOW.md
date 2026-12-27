# AI workflow note

## Tools

I used **Claude Code** (Claude Opus) in its desktop app, for code, tests, deployment and first drafts of these documents. It could run commands and use a browser, so it tested the app as well as writing it.

I split the work into steps and approved each one before the next: base, storage and live updates, deployment, sharing, import, tests and polish, documents. I made the product and infrastructure choices, entered the database password and keys myself, and approved each push.

## Where AI sped things up

- **Reusing earlier work.** The project starts from my own `google-clone` repository. AI worked out which parts to keep and moved them from SQLite and in-memory live connections to Postgres and Supabase Realtime.
- **Checking with several people.** It drove the app as two accounts at once, to test live edits, cursors and changing roles.
- **Edge cases.** It wrote tests for lost replies, late messages and damaged files that I wouldn't have had time for by hand.

## What was changed or rejected

- **The base's live updates** kept open connections in one server's memory. That can't work on Vercel, so it was replaced with Supabase Realtime.
- **Invitations for people without an account** were rejected. Emails aren't verified, so anyone could claim an invitation by signing up with that address.
- **Sending document text over the live channel** was avoided. The channel only says that something changed, and the API checks access.
- **A lost save could lose text.** If a save's reply never arrived, text typed afterwards could disappear. This was found in testing and fixed.
- **A finished import took you away** from a document you had opened meanwhile. It now stays in the background.
- **A test that proved nothing.** One cursor test still passed with the bug put back, because the cursor never moved. It was rewritten.

## How correctness was checked

- **Automated tests**, 55 by the end, plus type checks and linting, run before features were pushed.
- **Putting bugs back.** For the lost-save and cursor bugs, the fault was reintroduced to confirm that a test fails.
- **Random editing.** Three simulated people make 200 random edits with lost replies and delayed messages, and must end up with identical documents.
- **In a real browser**, first on my computer and then on the live site, including refused requests as well as successful ones.

## Limits of these checks

- Import was tested with generated Word files and one made by macOS.
- Phone layouts were checked at a simulated size.
- There are no automated browser tests. Those checks were done by driving the app during development.
