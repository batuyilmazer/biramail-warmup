/** The few biramail endpoints the add-on uses. */

export interface Budget {
  cap: number
  real: number
  target: number
  today: number
  sent_today: number
  remaining: number
  reason: string | null
  seeding_enabled: boolean
  per_seed_cap: number
  tapered: boolean
  tag: { name: string; value: string }
}

export interface SendInput {
  from: string
  to: string
  subject: string
  text: string
  html?: string
  headers?: Record<string, string>
}

export interface SeedReport {
  seed: string
  inbox: number
  spam: number
  missing: number
  replied: number
}

export interface BiramailApi {
  budget(seeds: number): Promise<Budget>
  send(input: SendInput, tag: Budget['tag']): Promise<string>
  report(day: string, seeds: SeedReport[]): Promise<void>
}

export class HttpBiramailApi implements BiramailApi {
  constructor(
    private readonly baseUrl: string,
    private readonly key: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchFn(this.baseUrl.replace(/\/+$/, '') + path, {
      method,
      headers: {
        authorization: `Bearer ${this.key}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    })
    const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${data.error?.message ?? ''}`)
    return data as T
  }

  budget(seeds: number) {
    return this.call<Budget>('GET', `/v1/warmup/budget?seeds=${seeds}`)
  }

  async send(input: SendInput, tag: Budget['tag']) {
    const r = await this.call<{ id: string }>('POST', '/v1/emails', { ...input, tags: [tag] })
    return r.id
  }

  async report(day: string, seeds: SeedReport[]) {
    if (seeds.length) await this.call('POST', '/v1/warmup/reports', { day, seeds })
  }
}
