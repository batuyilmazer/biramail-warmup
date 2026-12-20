# biramail-warmup

IP warm-up add-on for [biramail](https://github.com/batuyilmazer/biramail). It sends ordinary,
conversational mail from your base domain to seed inboxes you own, and in those inboxes it does
what a happy recipient does: moves the mail out of spam, marks it read, starred and important,
and replies to some of it. Mailbox providers learn from that engagement that mail from your IP
and domain is wanted.

It only runs inside the limits biramail sets:

- biramail's admin panel (**IP warm-up** tab) holds the warm-up schedule and the seed volume:
  a fixed count, a share of the room real traffic leaves, or "fill the remainder" of the day's
  cap. Real mail always goes first.
- Every run the add-on asks `GET /v1/warmup/budget` how many seed mails may still go out
  today, sends this run's share, spread over the hour, never more than the per-seed ceiling
  (default 10 per seed inbox per day).
- Seed mail carries the `warmup` tag, so biramail queues it behind real mail and keeps it apart
  in its counts.
- It reports per seed where its mails landed (`POST /v1/warmup/reports`). The panel shows the
  daily spam rate, and biramail's taper rule halves the volume once the schedule is over and
  spam placement stayed under 5% for 14 days. You switch seed mail off in the panel.

## Setup

1. **Seed inboxes.** Create a few dedicated accounts (Gmail and Yahoo work out of the box; any
   IMAP/SMTP account works with `custom`). Turn on 2-step verification and create an app
   password for each. Outlook needs OAuth and is not supported yet.
2. **Senders.** Pick addresses on your base domain to send from and make them real mailboxes
   (seeds reply to them).
3. **API key.** Create an API key for the base domain app in the biramail panel. Only that app
   may read the warm-up budget.
4. **Settings.** Copy `warmup.env.example` to `warmup.env` and fill it in. Seed passwords live
   only in this file; biramail never sees them.
5. **Run.**

   ```sh
   docker compose up -d        # uses compose.yaml next to warmup.env
   docker compose logs -f warmup
   ```

   Or from source: `npm ci && npm run build && node --env-file=warmup.env dist/index.js`.
   `npm run once` does a single run.

Start the warm-up in the biramail panel (set day 1). Until then the budget is the last
schedule step's cap, so set day 1 before you start the add-on on a fresh IP.

## How a run works

Every `INTERVAL_MINUTES` (default 60):

1. For each seed inbox with seed mail not handled yet: find our mails (by the `X-Warmup-Id`
   header) in the spam folder and move them to the inbox, then mark new ones read, starred and
   (Gmail) important, and reply to about `REPLY_RATE` of them through the seed's own SMTP.
2. Report per seed and day: inbox, spam, replied, and once a day is over, mails never found.
3. Ask for the budget and send this run's share of what is left between `SEND_START_HOUR` and
   `SEND_END_HOUR` (local time in `TZ`).

State (which mails went where) is kept in `STATE_FILE` for 7 days.

## Development

```sh
npm ci
npm run lint && npm run typecheck && npm test
```

## License

[AGPL-3.0-only](LICENSE), like biramail.
