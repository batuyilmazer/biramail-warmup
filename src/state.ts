import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/** One seed mail: where it went and what we saw of it in the seed inbox. */
export interface SentMail {
  seed: string
  sender: string
  subject: string
  /** UTC day it was sent. */
  day: string
  /** sent: not found yet; inbox / spam: where it first landed. */
  placement: 'sent' | 'inbox' | 'spam'
  engaged: boolean
  replied: boolean
}

export interface State {
  mails: Record<string, SentMail>
}

export interface StateStore {
  load(): Promise<State>
  save(state: State): Promise<void>
}

export class FileStateStore implements StateStore {
  constructor(private readonly path: string) {}

  async load(): Promise<State> {
    try {
      return JSON.parse(await readFile(this.path, 'utf8')) as State
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { mails: {} }
      throw err
    }
  }

  async save(state: State): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true })
    const tmp = `${this.path}.tmp`
    await writeFile(tmp, JSON.stringify(state))
    await rename(tmp, this.path)
  }
}

export class MemoryStateStore implements StateStore {
  state: State = { mails: {} }
  async load() {
    return structuredClone(this.state)
  }
  async save(state: State) {
    this.state = structuredClone(state)
  }
}

export const utcDay = (d: Date) => d.toISOString().slice(0, 10)

/** Forget mails older than `days`. */
export function prune(state: State, now: Date, days = 7): void {
  const oldest = utcDay(new Date(now.getTime() - days * 86_400_000))
  for (const [id, m] of Object.entries(state.mails)) if (m.day < oldest) delete state.mails[id]
}
