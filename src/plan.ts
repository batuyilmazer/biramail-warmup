import type { Rng } from './content.js'

/** Local hour in `tz` (0-23). */
export function localHour(now: Date, tz: string): number {
  const h = new Intl.DateTimeFormat('en-GB', {
    hour: 'numeric',
    hourCycle: 'h23',
    timeZone: tz,
  }).format(now)
  return Number(h)
}

/** Runs left today in the sending window, counting this one (0 outside the window). */
export function runsLeft(
  now: Date,
  o: { tz: string; startHour: number; endHour: number; intervalMinutes: number },
): number {
  const h = localHour(now, o.tz)
  if (h >= o.endHour) return 0
  const hours = h < o.startHour ? 0 : o.endHour - h
  if (hours === 0) return 0
  const minutesLeft = hours * 60 - now.getUTCMinutes()
  return Math.max(1, Math.ceil(minutesLeft / o.intervalMinutes))
}

/** How many seed mails this run sends: the rest of today's budget spread over the runs left. */
export function shareForRun(remaining: number, runs: number): number {
  if (remaining <= 0 || runs <= 0) return 0
  return Math.ceil(remaining / runs)
}

/**
 * Picks `n` recipients among seeds, always the least used one first, never past `cap` per seed
 * per day. `sentToday` is updated in place.
 */
export function pickSeeds(
  seeds: string[],
  sentToday: Map<string, number>,
  cap: number,
  n: number,
  rng: Rng,
): string[] {
  const out: string[] = []
  for (let i = 0; i < n; i++) {
    const open = seeds.filter((s) => (sentToday.get(s) ?? 0) < cap)
    if (open.length === 0) break
    const least = Math.min(...open.map((s) => sentToday.get(s) ?? 0))
    const candidates = open.filter((s) => (sentToday.get(s) ?? 0) === least)
    const seed = candidates[Math.floor(rng() * candidates.length)] as string
    sentToday.set(seed, (sentToday.get(seed) ?? 0) + 1)
    out.push(seed)
  }
  return out
}

/** `n` sorted random offsets in [0, spanMs), to spread sends over a run. */
export function spread(n: number, spanMs: number, rng: Rng): number[] {
  return Array.from({ length: n }, () => Math.floor(rng() * spanMs)).sort((a, b) => a - b)
}
