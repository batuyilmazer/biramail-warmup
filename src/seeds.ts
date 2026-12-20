import { ImapFlow, type SearchObject } from 'imapflow'
import nodemailer from 'nodemailer'
import type { SeedConfig } from './config.js'

/** A seed mail found in a seed inbox. */
export interface Found {
  uid: number
  warmupId: string
  messageId: string | null
  subject: string
}

export interface Reply {
  to: string
  subject: string
  inReplyTo: string | null
  text: string
  html: string
}

/** What the engine does in a seed inbox. */
export interface SeedSession {
  find(folder: 'inbox' | 'spam', senders: string[], since: Date): Promise<Found[]>
  /** Moves mails from the spam folder to the inbox ("not spam"). */
  rescue(uids: number[]): Promise<void>
  /** Marks inbox mails read, starred and (Gmail) important. */
  engage(uids: number[]): Promise<void>
  reply(reply: Reply): Promise<void>
  close(): Promise<void>
}

export type ConnectSeed = (seed: SeedConfig) => Promise<SeedSession>

export const WARMUP_HEADER = 'X-Warmup-Id'

const SPAM_NAMES = ['[Gmail]/Spam', 'Bulk', 'Spam', 'Junk', 'Bulk Mail', 'Junk E-mail']

function header(raw: Buffer | undefined, name: string): string | null {
  if (!raw) return null
  const m = raw.toString('utf8').match(new RegExp(`^${name}:[ \\t]*(.+(?:\\r?\\n[ \\t].+)*)`, 'im'))
  return m?.[1]?.replace(/\r?\n[ \t]+/g, ' ').trim() ?? null
}

export const connectImapSeed: ConnectSeed = async (seed) => {
  const client = new ImapFlow({
    host: seed.imap.host,
    port: seed.imap.port,
    secure: true,
    auth: { user: seed.address, pass: seed.password },
    logger: false,
  })
  await client.connect()
  let spamPath: string | null | undefined
  const spamFolder = async () => {
    if (spamPath !== undefined) return spamPath
    const boxes = await client.list()
    spamPath =
      boxes.find((b) => b.specialUse === '\\Junk')?.path ??
      boxes.find((b) => SPAM_NAMES.includes(b.path))?.path ??
      null
    return spamPath
  }
  const isGmail = () => client.capabilities.has('X-GM-EXT-1')

  return {
    async find(folder, senders, since) {
      const path = folder === 'inbox' ? 'INBOX' : await spamFolder()
      if (!path || senders.length === 0) return []
      const lock = await client.getMailboxLock(path)
      try {
        const query: SearchObject =
          senders.length === 1
            ? { from: senders[0], since }
            : { or: senders.map((from) => ({ from })), since }
        const uids = await client.search(query, { uid: true })
        if (!uids || uids.length === 0) return []
        const found: Found[] = []
        for await (const msg of client.fetch(
          uids,
          { uid: true, envelope: true, headers: [WARMUP_HEADER, 'message-id'] },
          { uid: true },
        )) {
          const id = header(msg.headers, WARMUP_HEADER)
          if (!id) continue
          found.push({
            uid: msg.uid,
            warmupId: id,
            messageId: msg.envelope?.messageId ?? header(msg.headers, 'message-id'),
            subject: msg.envelope?.subject ?? '',
          })
        }
        return found
      } finally {
        lock.release()
      }
    },
    async rescue(uids) {
      const path = await spamFolder()
      if (!path || uids.length === 0) return
      const lock = await client.getMailboxLock(path)
      try {
        await client.messageMove(uids, 'INBOX', { uid: true })
      } finally {
        lock.release()
      }
    },
    async engage(uids) {
      if (uids.length === 0) return
      const lock = await client.getMailboxLock('INBOX')
      try {
        await client.messageFlagsAdd(uids, ['\\Seen', '\\Flagged'], { uid: true })
        if (isGmail()) {
          await client.messageFlagsAdd(uids, ['\\Important'], { uid: true, useLabels: true })
        }
      } finally {
        lock.release()
      }
    },
    async reply(r) {
      const transport = nodemailer.createTransport({
        host: seed.smtp.host,
        port: seed.smtp.port,
        secure: seed.smtp.port === 465,
        auth: { user: seed.address, pass: seed.password },
      })
      try {
        await transport.sendMail({
          from: seed.address,
          to: r.to,
          subject: r.subject,
          text: r.text,
          html: r.html,
          ...(r.inReplyTo ? { inReplyTo: r.inReplyTo, references: [r.inReplyTo] } : {}),
        })
      } finally {
        transport.close()
      }
    },
    async close() {
      await client.logout().catch(() => client.close())
    },
  }
}
