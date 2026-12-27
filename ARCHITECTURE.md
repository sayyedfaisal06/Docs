# Architecture note

## Overview

```
Browser (React, canvas editor)
   │  HTTPS: accounts, documents, sharing, saving, reading changes
   ├────────────► Express API, one Vercel function ────► Postgres (Supabase)
   │
   │  WebSocket: "something changed", who's here, cursors
   └────────────► Supabase Realtime
```

The API is the only thing that reads or writes the database, and the only judge of who may do what. Realtime only makes things feel immediate: if it's down, the app checks for changes every 2 seconds.

## What I prioritised

1. **Never lose text.** Saving and merging got the most care and the most demanding tests.
2. **Sharing the server enforces.** Hiding a button isn't access control.
3. **Something reviewers can use at once.** One link, demo accounts, and a local setup with no accounts to create.

I left out comments, version history and email invitations to do these properly.

## How a document is stored

A document is a series of small changes: insert text, delete a range, or style a range. Each save adds one or more numbered **revisions** to `document_operations`. Now and then the browser also uploads a **snapshot**, so opening a document reads the snapshot and only the changes after it.

This makes saves small, keeps formatting exactly, and leaves the full history in place for a version history feature later. The cost is that the server can't read a document's text, so a server-side search would need extra work.

| Table                 | Holds                                                                |
| --------------------- | -------------------------------------------------------------------- |
| `users`, `sessions`   | Accounts (passwords hashed with scrypt) and sign-ins (hashed tokens) |
| `documents`           | Title, owner, latest revision, snapshot, live channel name           |
| `document_operations` | Every saved change, by revision                                      |
| `document_shares`     | Who else has access, as `viewer` or `editor`                         |
| `document_thumbnails` | The picture on each home page card                                   |

## Two people typing at once

1. A change appears at once for the person making it, and is sent about 200 ms later with the revision it was based on.
2. The server accepts it only if that is still the latest revision. This is a single SQL statement, so two saves can't both win, even on different server instances.
3. A refused browser reads what it missed, adjusts its own unsaved changes to fit (operational transformation), and tries again.

If a save works but its reply is lost, the browser doesn't know. It never alters a change it has already sent, and recognises its own when it reads the history back, so nothing is lost or saved twice.

## Sharing

|                                  | Viewer | Editor | Owner |
| -------------------------------- | :----: | :----: | :---: |
| Read, copy, print, download      |   ✓    |   ✓    |   ✓   |
| Edit, rename, see who has access |        |   ✓    |   ✓   |
| Share, change roles, delete      |        |        |   ✓   |

- Someone without access gets the same "not found" reply as for a document that doesn't exist.
- Role changes reach open documents straight away. Edits by someone who has just become a viewer are refused.
- Sharing works only with existing accounts. Sign-up doesn't verify emails, so an invitation held for an address could be claimed by whoever signs up with it first.

## Live updates

Vercel functions can't hold connections open, so a separate service has to. Supabase Realtime was already there with the database. No document text goes through it, only a signal to ask the API for changes, plus names and cursor positions.

Each document's channel has a long random name that only the API gives out, to people with access. Removing someone renames the channel, so they can't keep listening.

## Importing files

Files are read in the browser and never uploaded. Markdown (`marked`) and Word (`mammoth`) become HTML, which goes through the same reader as pasted content. It takes only text and formatting the editor knows, so scripts in a file never run.

## Security

- Session cookies can't be read by scripts, are HTTPS-only in production, and aren't sent with other sites' form posts.
- Row-level security is on for every table with no policies, so the public Supabase key can't read any data.
- Input is validated on the server, and sign-in attempts are rate limited.

## Known trade-offs

- **Canvas editor:** gives exact page layout, but screen readers can't read the text. That would be the first thing to fix for real use.
- **Rate limits are kept per server instance,** so they're approximate on Vercel. A shared store would fix that.
- **The database connection is encrypted but doesn't verify Supabase's certificate,** which Node doesn't know by default. Adding Supabase's certificate would close this gap.
- **History is never trimmed.** That's fine at this size; a long-lived service would compact old revisions.
