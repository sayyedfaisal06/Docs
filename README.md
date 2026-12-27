# Inkwell

A lightweight collaborative document editor, inspired by Google Docs. Write and format documents, import files, share them as editor or viewer, and see other people's text and cursors as they type.

**Live app:** https://docs-lilac-ten-73.vercel.app

Other documents: [architecture note](ARCHITECTURE.md) · [AI workflow note](AI_WORKFLOW.md) · [submission checklist](SUBMISSION.md)

## Try it

Sign in with a demo account, or create your own (no email is sent, and any address works).

| Account                | Password              | Welcome to Inkwell | Team meeting notes |
| ---------------------- | --------------------- | ------------------ | ------------------ |
| `maya@inkwell.example` | `cedar-harbor-9750`   | Owner              | Viewer             |
| `omar@inkwell.example` | `maple-coral-6378`    | Editor             | Owner              |
| `lena@inkwell.example` | `lantern-willow-2179` | Viewer             | Editor             |

To see live editing and sharing:

1. Sign in as Maya in one browser, and as Omar in a private window or another browser.
2. Open **Welcome to Inkwell** in both and type. Each sees the other's text and cursor.
3. As Maya, click **Share** and change Omar to **Viewer**. His toolbar disappears and he can no longer type.

The demo accounts are public, so other reviewers may have changed their documents. Please don't put anything private in them.

## What works

- **Documents:** create, rename, edit, reopen and delete. Changes save by themselves as you type, and formatting survives a reload.
- **Formatting:** bold, italic, underline, strikethrough, colours, fonts and sizes, title and headings, alignment and spacing, and bulleted, numbered and check lists.
- **Import:** turns a file into a new, editable document (details below).
- **Sharing:** an owner shares by email as **editor** or **viewer**, changes roles, or removes people. The home page filters by **Owned by me** and **Shared with me**. The server checks the role on every request.
- **Live editing:** text, cursors and who's here. Edits made at the same moment are merged.
- **Also:** undo and redo, copy and paste with formatting, word count, print, and download as text or a web page.

### Importing files

Click **Import a file** on the home page.

| Type    | What is kept                                                             |
| ------- | ------------------------------------------------------------------------ |
| `.txt`  | Every line                                                               |
| `.md`   | Headings, bold, italic, strikethrough, nested lists, checklists and code |
| `.docx` | Title, headings, bold, italic, underline, strikethrough and lists        |

Files can be up to 5 MB and 500,000 characters. Pictures, link addresses and table layout aren't kept (a table's text is, with tabs between cells). Older `.doc` files aren't supported.

## Not done, or limited

- You can only share with someone who already has an account, and no invitation email is sent.
- There is no password reset or email verification.
- No comments, version history, links, images or tables in the editor.
- The editor draws text on a canvas, so screen readers can't read a document's content. The rest of the app uses ordinary, labelled controls.
- It's designed for a computer. The pages fit a phone, but typing on a real phone hasn't been tested.
- If Supabase Realtime can't be reached, other people's changes take about 2 seconds to arrive and cursors aren't shown.

**With another 2–4 hours:** version history (every revision is already stored), Markdown export, browser tests for the sharing flow, and invitations for people without an account yet.

## Run it on your computer

You need [Node.js 24](https://nodejs.org) and [pnpm 10](https://pnpm.io/installation). Nothing else: without any settings, the server keeps its data in a small Postgres of its own.

```bash
pnpm install
pnpm db:seed
pnpm dev
```

Then open http://localhost:5173 and sign in with a demo account. Run `pnpm db:seed` while the app is stopped, as only one program can use the built-in database at a time.

Without Supabase, other people's edits arrive within about 2 seconds and cursors aren't shown. To sign in as two people on one computer, use a private window or a second browser.

### With Supabase (optional)

This adds the hosted database, instant updates and cursors, as on the live app. The free plan is enough.

1. Copy `apps/server/.env.example` to `apps/server/.env` and set `DATABASE_URL` to the project's **Transaction pooler** address.
2. Copy `apps/web/.env.example` to `apps/web/.env` and set the project URL and publishable key.
3. Create the tables, then add the demo accounts: `pnpm db:migrate`, then `pnpm db:seed`.

### Tests and checks

```bash
pnpm test
pnpm typecheck
pnpm lint
```

There are 55 tests. They need no accounts or settings:

- **Server (33):** the real API on an in-memory Postgres, covering accounts, saving, conflicting saves, and what each role may do.
- **Web (22):** importing each file type and refusing bad files, and several editors working at once while replies are lost and messages arrive late.

## Deploy to Vercel

Import the repository with the **Other** preset (the rest comes from `vercel.json`) and set `DATABASE_URL`, `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. Each push to `main` deploys.

## Where things are

| Folder        | What's in it                                                                            |
| ------------- | --------------------------------------------------------------------------------------- |
| `apps/web`    | The React app. `src/editor` is the editor; `src/lib` is saving, live updates and import |
| `apps/server` | The Express API, database schema and seed                                               |
| `packages/ui` | Sign-in pages, icons and other shared pieces                                            |
| `api`         | The API's entry point on Vercel                                                         |

## Where the code comes from

This project started from my own earlier repository, `google-clone`, rather than from nothing. The editor engine (canvas drawing, text layout, formatting, merging of simultaneous edits) and the base of the interface and sign-in come from there.

New or rewritten for this assignment: the Postgres storage, sharing and roles for documents, live updates over Supabase, file import, the demo data, deployment, and the tests for documents, sharing, import and live editing. The [AI workflow note](AI_WORKFLOW.md) says how AI was used.
