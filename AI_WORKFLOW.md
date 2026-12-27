# AI workflow note

## Tools

I used **Claude Code** (Claude Opus) in its desktop app, for code, tests, deployment and the first drafts of these documents. It could run commands and use a browser, so it did most of the testing too.

The work was split into steps, and I gave the go-ahead for each one and for each push.

- **I decided** to use Vercel and Supabase, with Supabase Realtime for live updates. I entered the database password and keys myself.
- **Claude proposed** most of the detailed design, such as how sharing and import behave, and I approved it step by step.

## Where AI sped things up

- **Storage and live updates.** It wrote the Postgres storage and the Supabase Realtime connection, and got both running on Vercel.
- **Checking with several people.** It drove the app as two accounts at once, to test live edits, cursors and changing roles.
- **Edge cases.** It wrote tests for lost replies, late messages and damaged files, which are slow to set up by hand.

## What was changed or rejected

I found the first problem below. Claude found the others while designing, testing or checking its own work.

- **Sign-up didn't work** when I first tried it: the app couldn't reach its server, because both were using the same port setting. The server now has a setting of its own.
- **Live updates held open by our own server** were rejected. Vercel functions can't keep connections open, so Supabase Realtime does that part.
- **Invitations for people without an account** were left out. Emails aren't verified, so anyone could claim an invitation by signing up with that address.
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
