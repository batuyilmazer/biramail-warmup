import { describe, expect, it } from 'vitest'
import type { BiramailApi, Budget, SeedReport, SendInput } from '../src/api.js'
import { parseSeed } from '../src/config.js'
import { WarmupEngine } from '../src/engine.js'
import type { Found, Reply, SeedSession } from '../src/seeds.js'
import { MemoryStateStore } from '../src/state.js'

const silent = { info() {}, warn() {} }

/** A deterministic generator, so tests do not depend on Math.random. */
function seq(values: number[]) {
  let i = 0
  return () => values[i++ % values.length] as number
}

class FakeApi implements BiramailApi {
  sent: (SendInput & { tag: string })[] = []
  reports: { day: string; seeds: SeedReport[] }[] = []
  constructor(public b: Partial<Budget>) {}
  async budget() {
    return {
      cap: 100,
      real: 0,
      target: 100,
      today: 100,
      sent_today: 0,
      remaining: 100,
      reason: null,
      seeding_enabled: true,
      per_seed_cap: 10,
      tapered: false,
      tag: { name: 'warmup', value: 'seed' },
      ...this.b,
    }
  }
  async send(input: SendInput, tag: Budget['tag']) {
    this.sent.push({ ...input, tag: tag.name })
    return `msg-${this.sent.length}`
  }
  async report(day: string, seeds: SeedReport[]) {
    this.reports.push({ day, seeds })
  }
}

/** Seed inboxes in memory: what the API sent lands in inbox or spam. */
class FakeInboxes {
  boxes = new Map<string, { inbox: Found[]; spam: Found[]; flags: Set<number>; replies: Reply[] }>()
  uid = 1
  box(seed: string) {
    let b = this.boxes.get(seed)
    if (!b) {
      b = { inbox: [], spam: [], flags: new Set(), replies: [] }
      this.boxes.set(seed, b)
    }
    return b
  }
  deliver(api: FakeApi, toSpam: (i: number) => boolean) {
    for (const [i, m] of api.sent.entries()) {
      const f = {
        uid: this.uid++,
        warmupId: m.headers?.['X-Warmup-Id'] ?? '',
        messageId: `<${i}@x>`,
        subject: m.subject,
      }
      this.box(m.to)[toSpam(i) ? 'spam' : 'inbox'].push(f)
    }
  }
  connect = async (seed: { address: string }): Promise<SeedSession> => {
    const b = this.box(seed.address)
    return {
      find: async (folder) => [...b[folder]],
      rescue: async (uids) => {
        b.inbox.push(...b.spam.filter((f) => uids.includes(f.uid)))
        b.spam = b.spam.filter((f) => !uids.includes(f.uid))
      },
      engage: async (uids) => {
        for (const u of uids) b.flags.add(u)
      },
      reply: async (r) => {
        b.replies.push(r)
      },
      close: async () => {},
    }
  }
}

const seeds = [
  parseSeed('SEED_1', 'gmail,one@gmail.com,abcd efgh ijkl mnop'),
  parseSeed('SEED_2', 'yahoo,two@yahoo.com,pass'),
]
const config = {
  senders: ['Batu <batu@example.com>', 'claude@example.com'],
  seeds,
  REPLY_RATE: 0.5,
  SEND_START_HOUR: 0,
  SEND_END_HOUR: 24,
  TZ: 'UTC',
  INTERVAL_MINUTES: 60,
}

function setup(budget: Partial<Budget>, now = new Date('2026-12-20T20:00:00Z')) {
  const api = new FakeApi(budget)
  const inboxes = new FakeInboxes()
  const store = new MemoryStateStore()
  const sleeps: number[] = []
  const engine = new WarmupEngine({
    config,
    api,
    connect: inboxes.connect,
    store,
    log: silent,
    rng: seq([0.1, 0.6, 0.3, 0.9, 0.45]),
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms)
    },
  })
  return { api, inboxes, store, engine, sleeps }
}

describe('WarmupEngine', () => {
  it('sends this run’s share, tagged, spread over the hour and spread across seeds', async () => {
    // 20:00 UTC, window ends 24:00: 4 runs left, 12 remaining -> 3 this run.
    const { api, store, sleeps } = setup({ remaining: 12 })
    const e = new WarmupEngine({
      config,
      api,
      connect: async () => {
        throw new Error('no inbox needed')
      },
      store,
      log: silent,
      rng: seq([0.1, 0.6, 0.3]),
      now: () => new Date('2026-12-20T20:00:00Z'),
      sleep: async (ms) => {
        sleeps.push(ms)
      },
    })
    await e.run()
    expect(api.sent).toHaveLength(3)
    expect(api.sent.every((m) => m.tag === 'warmup' && m.headers?.['X-Warmup-Id'])).toBe(true)
    expect(new Set(api.sent.map((m) => m.to))).toEqual(new Set(['one@gmail.com', 'two@yahoo.com']))
    expect(sleeps.reduce((a, b) => a + b, 0)).toBeLessThan(48 * 60_000)
    expect(Object.keys(store.state.mails)).toHaveLength(3)
  })

  it('never passes the per-seed cap and stops when seeding is off', async () => {
    const capped = setup({ remaining: 50, per_seed_cap: 2 })
    await capped.engine.run()
    expect(capped.api.sent).toHaveLength(4)
    await capped.engine.run()
    expect(capped.api.sent).toHaveLength(4)

    const off = setup({ remaining: 50, seeding_enabled: false })
    await off.engine.run()
    expect(off.api.sent).toHaveLength(0)
  })

  it('rescues from spam, engages, replies to some and reports placement', async () => {
    const { api, inboxes, engine, store } = setup({ remaining: 16, per_seed_cap: 10 })
    await engine.run()
    const sent = api.sent.length
    expect(sent).toBe(4)
    inboxes.deliver(api, (i) => i === 0)
    api.b.remaining = 0
    await engine.run()

    const mails = Object.values(store.state.mails)
    expect(mails.filter((m) => m.placement === 'spam')).toHaveLength(1)
    expect(mails.filter((m) => m.placement === 'inbox')).toHaveLength(3)
    expect(mails.every((m) => m.engaged)).toBe(true)
    for (const b of inboxes.boxes.values()) expect(b.spam).toHaveLength(0)
    const replies = [...inboxes.boxes.values()].flatMap((b) => b.replies)
    expect(replies.length).toBeGreaterThan(0)
    expect(replies.length).toBeLessThan(sent)
    expect(replies[0]?.subject).toMatch(/^Re: /)
    expect(['batu@example.com', 'claude@example.com']).toContain(replies[0]?.to)

    const last = api.reports.at(-1)
    expect(last?.day).toBe('2026-12-20')
    const total = (k: keyof SeedReport) =>
      (last?.seeds ?? []).reduce((a, s) => a + (s[k] as number), 0)
    expect(total('inbox')).toBe(3)
    expect(total('spam')).toBe(1)
    expect(total('missing')).toBe(0)
    expect(total('replied')).toBe(replies.length)
  })

  it('counts mails never found as missing once their day is over', async () => {
    // 4 runs left at 20:00 UTC: 8 remaining -> 2 this run.
    const { api, engine, store } = setup({ remaining: 8 })
    await engine.run()
    const next = new WarmupEngine({
      config,
      api,
      connect: async (seed) => new FakeInboxes().connect(seed),
      store,
      log: silent,
      rng: seq([0.5]),
      now: () => new Date('2026-12-21T09:00:00Z'),
      sleep: async () => {},
    })
    api.b.remaining = 0
    await next.run()
    const day = api.reports.find((r) => r.day === '2026-12-20')
    expect(day?.seeds.reduce((a, s) => a + s.missing, 0)).toBe(2)
  })
})
