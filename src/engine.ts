import { randomUUID } from 'node:crypto'
import type { BiramailApi, SeedReport } from './api.js'
import { addressOf, type Config, type SeedConfig } from './config.js'
import { compose, composeReply, firstName, type Rng } from './content.js'
import { pickSeeds, runsLeft, shareForRun, spread } from './plan.js'
import { type ConnectSeed, WARMUP_HEADER } from './seeds.js'
import { prune, type State, type StateStore, utcDay } from './state.js'

export interface Log {
  info(msg: string, fields?: Record<string, unknown>): void
  warn(msg: string, fields?: Record<string, unknown>): void
}

export const consoleLog: Log = {
  info: (msg, fields) => console.log(JSON.stringify({ level: 'info', msg, ...fields })),
  warn: (msg, fields) => console.warn(JSON.stringify({ level: 'warn', msg, ...fields })),
}

export interface Deps {
  config: Pick<
    Config,
    | 'senders'
    | 'seeds'
    | 'REPLY_RATE'
    | 'SEND_START_HOUR'
    | 'SEND_END_HOUR'
    | 'TZ'
    | 'INTERVAL_MINUTES'
  >
  api: BiramailApi
  connect: ConnectSeed
  store: StateStore
  log?: Log
  rng?: Rng
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
}

const DAY_MS = 86_400_000
/** How far back seed inboxes are searched. */
const LOOKBACK_DAYS = 3

const senderName = (sender: string) =>
  sender.match(/^\s*"?([^"<]+?)"?\s*</)?.[1]?.trim() ?? firstName(addressOf(sender))

/**
 * One run: engage with seed mail that arrived (rescue from spam, mark read and important,
 * sometimes reply), report placement to biramail, then send this run's share of the budget.
 */
export class WarmupEngine {
  private readonly log: Log
  private readonly rng: Rng
  private readonly now: () => Date
  private readonly sleep: (ms: number) => Promise<void>

  constructor(private readonly d: Deps) {
    this.log = d.log ?? consoleLog
    this.rng = d.rng ?? Math.random
    this.now = d.now ?? (() => new Date())
    this.sleep = d.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
  }

  async run(): Promise<void> {
    const state = await this.d.store.load()
    prune(state, this.now())
    await this.engage(state)
    await this.d.store.save(state)
    await this.report(state)
    await this.send(state)
  }

  async engage(state: State): Promise<void> {
    const since = new Date(this.now().getTime() - LOOKBACK_DAYS * DAY_MS)
    const senders = [...new Set(this.d.config.senders.map(addressOf))]
    for (const seed of this.d.config.seeds) {
      const pending = Object.values(state.mails).some((m) => m.seed === seed.address && !m.engaged)
      if (!pending) continue
      try {
        await this.engageSeed(state, seed, senders, since)
      } catch (err) {
        this.log.warn('seed inbox failed', { seed: seed.address, error: String(err) })
      }
    }
  }

  private async engageSeed(state: State, seed: SeedConfig, senders: string[], since: Date) {
    const s = await this.d.connect(seed)
    try {
      const mine = (id: string) => state.mails[id]?.seed === seed.address
      const spam = (await s.find('spam', senders, since)).filter((f) => mine(f.warmupId))
      for (const f of spam) {
        const m = state.mails[f.warmupId]
        if (m && m.placement === 'sent') m.placement = 'spam'
      }
      await s.rescue(spam.map((f) => f.uid))

      const inbox = (await s.find('inbox', senders, since)).filter((f) => mine(f.warmupId))
      const fresh = inbox.filter((f) => !state.mails[f.warmupId]?.engaged)
      for (const f of inbox) {
        const m = state.mails[f.warmupId]
        if (m && m.placement === 'sent') m.placement = 'inbox'
      }
      await s.engage(fresh.map((f) => f.uid))
      for (const f of fresh) {
        const m = state.mails[f.warmupId]
        if (!m) continue
        m.engaged = true
        if (!m.replied && this.rng() < this.d.config.REPLY_RATE) {
          const r = composeReply(this.rng, f.subject || m.subject, firstName(seed.address))
          try {
            await s.reply({ to: addressOf(m.sender), inReplyTo: f.messageId, ...r })
            m.replied = true
          } catch (err) {
            this.log.warn('reply failed', { seed: seed.address, error: String(err) })
          }
        }
      }
      this.log.info('seed inbox done', {
        seed: seed.address,
        rescued: spam.length,
        engaged: fresh.length,
      })
    } finally {
      await s.close()
    }
  }

  /** Per seed counts of each recent day; mails still unseen count as missing once the day is over. */
  async report(state: State): Promise<void> {
    const today = utcDay(this.now())
    const days = [...new Set(Object.values(state.mails).map((m) => m.day))]
      .filter((d) => d >= utcDay(new Date(this.now().getTime() - (LOOKBACK_DAYS - 1) * DAY_MS)))
      .sort()
    for (const day of days) {
      const rows: SeedReport[] = this.d.config.seeds.map((seed) => {
        const mails = Object.values(state.mails).filter(
          (m) => m.day === day && m.seed === seed.address,
        )
        return {
          seed: seed.address,
          inbox: mails.filter((m) => m.placement === 'inbox').length,
          spam: mails.filter((m) => m.placement === 'spam').length,
          missing: day < today ? mails.filter((m) => m.placement === 'sent').length : 0,
          replied: mails.filter((m) => m.replied).length,
        }
      })
      try {
        await this.d.api.report(
          day,
          rows.filter((r) => r.inbox + r.spam + r.missing + r.replied > 0),
        )
      } catch (err) {
        this.log.warn('report failed', { day, error: String(err) })
      }
    }
  }

  async send(state: State): Promise<number> {
    const c = this.d.config
    const budget = await this.d.api.budget(c.seeds.length)
    if (!budget.seeding_enabled || budget.remaining <= 0) {
      this.log.info('nothing to send', { remaining: budget.remaining, reason: budget.reason })
      return 0
    }
    const runs = runsLeft(this.now(), {
      tz: c.TZ,
      startHour: c.SEND_START_HOUR,
      endHour: c.SEND_END_HOUR,
      intervalMinutes: c.INTERVAL_MINUTES,
    })
    const today = utcDay(this.now())
    const counts = new Map<string, number>()
    for (const m of Object.values(state.mails)) {
      if (m.day === today) counts.set(m.seed, (counts.get(m.seed) ?? 0) + 1)
    }
    const share = shareForRun(budget.remaining, runs)
    const targets = pickSeeds(
      c.seeds.map((s) => s.address),
      counts,
      budget.per_seed_cap,
      share,
      this.rng,
    )
    if (targets.length === 0) {
      this.log.info('nothing to send', { remaining: budget.remaining, runs_left: runs })
      return 0
    }
    // Spread over most of the interval so sends do not come in a burst.
    const offsets = spread(targets.length, c.INTERVAL_MINUTES * 60_000 * 0.8, this.rng)
    let waited = 0
    let sent = 0
    for (const [i, to] of targets.entries()) {
      const at = offsets[i] ?? 0
      await this.sleep(at - waited)
      waited = at
      const sender = c.senders[Math.floor(this.rng() * c.senders.length)] as string
      const msg = compose(this.rng, senderName(sender), firstName(to))
      const id = randomUUID()
      try {
        await this.d.api.send(
          { from: sender, to, ...msg, headers: { [WARMUP_HEADER]: id } },
          budget.tag,
        )
        state.mails[id] = {
          seed: to,
          sender,
          subject: msg.subject,
          day: utcDay(this.now()),
          placement: 'sent',
          engaged: false,
          replied: false,
        }
        sent++
        await this.d.store.save(state)
      } catch (err) {
        this.log.warn('send failed', { to, error: String(err) })
      }
    }
    this.log.info('sent', { sent, planned: targets.length, remaining: budget.remaining })
    return sent
  }
}
