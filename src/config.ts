import { z } from 'zod'

/** A seed inbox: an account we own whose IMAP/SMTP we use to engage with seed mail. */
export interface SeedConfig {
  provider: 'gmail' | 'yahoo' | 'custom'
  address: string
  password: string
  imap: { host: string; port: number }
  smtp: { host: string; port: number }
}

const PROVIDERS = {
  gmail: { imap: 'imap.gmail.com', smtp: 'smtp.gmail.com' },
  yahoo: { imap: 'imap.mail.yahoo.com', smtp: 'smtp.mail.yahoo.com' },
} as const

const Env = z.object({
  /** biramail API, e.g. https://api.mail.example.com */
  BIRAMAIL_API_URL: z.url(),
  /** API key of the base domain app: it sends the seed mail and reads the warm-up budget. */
  BIRAMAIL_API_KEY: z.string().min(10),
  /** Sender addresses of the base domain, comma separated, optionally `Name <address>`. */
  SENDERS: z.string().min(3),
  /** Share of seed mails the seed inbox answers. */
  REPLY_RATE: z.coerce.number().min(0).max(1).default(0.3),
  /** Local hours (in TZ) seed mail goes out in: [start, end). */
  SEND_START_HOUR: z.coerce.number().int().min(0).max(23).default(8),
  SEND_END_HOUR: z.coerce.number().int().min(1).max(24).default(22),
  TZ: z.string().default('Europe/Istanbul'),
  /** Where the add-on keeps which mails it sent and found. */
  STATE_FILE: z.string().default('./data/state.json'),
  /** Minutes between runs. */
  INTERVAL_MINUTES: z.coerce.number().int().min(5).max(240).default(60),
})

export type Config = z.infer<typeof Env> & { senders: string[]; seeds: SeedConfig[] }

/**
 * Seeds come from `SEED_1`, `SEED_2`, ...:
 * `gmail,me@gmail.com,app password` or `custom,me@x.org,password,imap.x.org:993,smtp.x.org:465`.
 */
export function parseSeed(name: string, value: string): SeedConfig {
  const [provider, address, password, imap, smtp] = value.split(',').map((x) => x.trim())
  if (!address?.includes('@') || !password)
    throw new Error(`${name}: expected provider,address,password`)
  const hostPort = (v: string | undefined, port: number, what: string) => {
    if (!v) throw new Error(`${name}: custom seeds need ${what} host[:port]`)
    const [host, p] = v.split(':')
    return { host: host as string, port: p ? Number(p) : port }
  }
  if (provider === 'gmail' || provider === 'yahoo') {
    return {
      provider,
      address: address.toLowerCase(),
      password: password.replace(/\s+/g, ''),
      imap: { host: PROVIDERS[provider].imap, port: 993 },
      smtp: { host: PROVIDERS[provider].smtp, port: 465 },
    }
  }
  if (provider === 'custom') {
    return {
      provider,
      address: address.toLowerCase(),
      password,
      imap: hostPort(imap, 993, 'an IMAP'),
      smtp: hostPort(smtp, 465, 'an SMTP'),
    }
  }
  throw new Error(`${name}: unknown provider "${provider}" (gmail, yahoo or custom)`)
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.parse(env)
  const seeds = Object.entries(env)
    .filter(([k, v]) => /^SEED_\d+$/.test(k) && v)
    .sort(([a], [b]) => Number(a.slice(5)) - Number(b.slice(5)))
    .map(([k, v]) => parseSeed(k, v as string))
  if (seeds.length === 0) throw new Error('No seed inboxes: set SEED_1, SEED_2, ...')
  const senders = parsed.SENDERS.split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  return { ...parsed, senders, seeds }
}

/** The bare address of `Name <a@b>` or `a@b`. */
export const addressOf = (sender: string) =>
  (sender.match(/<([^>]+)>/)?.[1] ?? sender).trim().toLowerCase()
