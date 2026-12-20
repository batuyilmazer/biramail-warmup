import { describe, expect, it } from 'vitest'
import { loadConfig, parseSeed } from '../src/config.js'
import { compose, composeReply, firstName } from '../src/content.js'
import { localHour, pickSeeds, runsLeft, shareForRun, spread } from '../src/plan.js'

describe('plan', () => {
  const o = { tz: 'Europe/Istanbul', startHour: 8, endHour: 22, intervalMinutes: 60 }

  it('counts the runs left in the local sending window', () => {
    expect(localHour(new Date('2026-12-20T05:30:00Z'), 'Europe/Istanbul')).toBe(8)
    expect(runsLeft(new Date('2026-12-20T05:00:00Z'), o)).toBe(14)
    expect(runsLeft(new Date('2026-12-20T18:30:00Z'), o)).toBe(1)
    expect(runsLeft(new Date('2026-12-20T19:00:00Z'), o)).toBe(0)
    expect(runsLeft(new Date('2026-12-20T03:00:00Z'), o)).toBe(0)
  })

  it('spreads the remaining budget over the runs', () => {
    expect(shareForRun(100, 14)).toBe(8)
    expect(shareForRun(3, 1)).toBe(3)
    expect(shareForRun(5, 0)).toBe(0)
  })

  it('fills the least used seed first and respects the cap', () => {
    const counts = new Map([['a', 2]])
    const picked = pickSeeds(['a', 'b', 'c'], counts, 3, 10, () => 0)
    expect(picked).toEqual(['b', 'c', 'b', 'c', 'a', 'b', 'c'])
    expect([...counts.values()].every((n) => n === 3)).toBe(true)
  })

  it('spreads sends over the span', () => {
    const offs = spread(
      4,
      1000,
      (() => {
        let i = 0
        return () => [0.9, 0.1, 0.5, 0.3][i++] as number
      })(),
    )
    expect(offs).toEqual([100, 300, 500, 900])
  })
})

describe('config', () => {
  it('parses seeds of each provider', () => {
    expect(parseSeed('S', 'gmail,Me@Gmail.com,abcd efgh ijkl mnop')).toMatchObject({
      address: 'me@gmail.com',
      password: 'abcdefghijklmnop',
      imap: { host: 'imap.gmail.com', port: 993 },
    })
    expect(parseSeed('S', 'custom,me@x.org,pw,imap.x.org,smtp.x.org:587')).toMatchObject({
      imap: { host: 'imap.x.org', port: 993 },
      smtp: { host: 'smtp.x.org', port: 587 },
    })
    expect(() => parseSeed('S', 'outlook,me@x.org,pw')).toThrow(/unknown provider/)
    expect(() => parseSeed('S', 'gmail,nope')).toThrow(/expected/)
  })

  it('loads seeds in order and needs at least one', () => {
    const env = {
      BIRAMAIL_API_URL: 'https://api.example.com',
      BIRAMAIL_API_KEY: 'bm_live_0123456789',
      SENDERS: 'Batu <batu@example.com>, claude@example.com',
    }
    expect(() => loadConfig(env)).toThrow(/SEED_1/)
    const c = loadConfig({ ...env, SEED_2: 'yahoo,b@yahoo.com,p', SEED_1: 'gmail,a@gmail.com,p' })
    expect(c.seeds.map((s) => s.address)).toEqual(['a@gmail.com', 'b@yahoo.com'])
    expect(c.senders).toEqual(['Batu <batu@example.com>', 'claude@example.com'])
    expect(c.REPLY_RATE).toBe(0.3)
  })
})

describe('content', () => {
  it('writes short notes and replies without links', () => {
    let i = 0
    const rng = () => [0.2, 0.5, 0.1, 0.8, 0.3, 0.6][i++ % 6] as number
    const m = compose(rng, 'Batu', 'Ayse')
    expect(m.text).toContain('Ayse')
    expect(m.text).toMatch(/Batu$/)
    expect(m.text).not.toMatch(/https?:/)
    expect(m.html).toMatch(/^<p>/)
    expect(composeReply(rng, 'Kısa bir soru', 'Ayse').subject).toBe('Re: Kısa bir soru')
    expect(composeReply(rng, 'Re: x', 'A').subject).toBe('Re: x')
    expect(firstName('ayse.yilmaz42@gmail.com')).toBe('Ayse')
  })
})
