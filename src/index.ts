import { HttpBiramailApi } from './api.js'
import { loadConfig } from './config.js'
import { consoleLog, WarmupEngine } from './engine.js'
import { connectImapSeed } from './seeds.js'
import { FileStateStore } from './state.js'

const config = loadConfig()
const engine = new WarmupEngine({
  config,
  api: new HttpBiramailApi(config.BIRAMAIL_API_URL, config.BIRAMAIL_API_KEY),
  connect: connectImapSeed,
  store: new FileStateStore(config.STATE_FILE),
})

consoleLog.info('biramail-warmup started', {
  seeds: config.seeds.length,
  senders: config.senders.length,
  interval_minutes: config.INTERVAL_MINUTES,
})

const once = process.argv.includes('--once')
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0))

for (;;) {
  const started = Date.now()
  try {
    await engine.run()
  } catch (err) {
    consoleLog.warn('run failed', { error: String(err) })
  }
  if (once) break
  const wait = Math.max(0, config.INTERVAL_MINUTES * 60_000 - (Date.now() - started))
  await new Promise((r) => setTimeout(r, wait))
}
