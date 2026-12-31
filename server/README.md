# Prepd's server

Checks an invite code, runs one of Prepd's own jobs on Claude, and sends the answer back. It doesn't save or log what people write.
Online at https://prepd-server.vercel.app (Vercel project `prepd-server`, free Upstash database `prepd-codes`).

## Codes (run in this folder)

    vercel env run -e production -- npm run codes                        # everyone, what they used, what it cost
    vercel env run -e production -- npm run codes -- new Riya            # a code for Riya, 3 interviews
    vercel env run -e production -- npm run codes -- more CODE 2         # 2 more interviews
    vercel env run -e production -- npm run codes -- off CODE            # stop a code (on CODE to restart it)

## What people told us (from inside the app)

    vercel env run -e production -- npm run notes                        # read them all
    vercel env run -e production -- npm run notes -- done ID             # delete one you've dealt with

## Who's waiting for Windows

    vercel env run -e production -- npm run waiting                      # emails from the landing page
    vercel env run -e production -- npm run waiting -- forget EMAIL      # delete one, if someone asks

## Settings in Vercel

- `ANTHROPIC_API_KEY`: needed. Until it's set, the server says it isn't ready.
- `PREPD_TOTAL_USD` (30) and `PREPD_CODE_USD` (1.5): the spending limits.

## Working on it

`npm test`, `npm run dev -- --fake` (no AI, no cost). After changing the app's AI instructions run `npm run build`, then `vercel deploy --prod`.
