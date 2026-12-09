import { Bot, Context } from 'node-telegram-bot-api'
import { BOT_TOKEN } from '../config.js'
import { logger } from '../logger.js'

export const bot: Bot = new Bot(BOT_TOKEN)

const commandOf = (ctx: Context): string | undefined =>
  (ctx.message ?? ctx.channelPost)?.text?.split(/\s/, 1)[0]

// The one error boundary for all handlers, so they do not catch errors themselves.
bot.catch((err, ctx) => {
  logger.error(
    {
      err,
      updateID: ctx.update.update_id,
      command: commandOf(ctx),
      callbackData: ctx.callbackQuery?.data,
    },
    'Unhandled error while processing update',
  )
})
