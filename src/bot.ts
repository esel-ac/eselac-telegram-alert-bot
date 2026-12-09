import { run } from 'node-telegram-bot-api/node'
import { scheduleAlerts } from './alerts.js'
import { registerCommands } from './commands.js'
import { resumeLiveLocation } from './liveLocation.js'
import { logger } from './logger.js'
import { bot } from './telegram/bot.js'

registerCommands()
await resumeLiveLocation()
await scheduleAlerts()

logger.info('Bot successfully started!')

try {
  await run(bot, {
    onError: (err) => {
      logger.error({ err }, 'Telegram bot polling error')
    },
  })
} catch (err) {
  logger.fatal({ err }, 'Telegram bot polling stopped')
  process.exit(1)
}

// run() resolves on SIGINT/SIGTERM, but the timers would keep the process alive.
process.exit(0)
