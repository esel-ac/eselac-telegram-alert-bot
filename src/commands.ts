import { DateTime } from 'luxon'
import { Context, NextFn } from 'node-telegram-bot-api'
import {
  getBikeOrUndefined,
  getToDos,
  getUnlockCodeOrUndefined,
  setAvailability,
  setBikeAttributes,
  setUnlockCode,
} from './api/eselApi.js'
import { ADMIN_ANNOUNCEMENTS_CHANNEL_ID, ADMIN_CHAT_ID } from './config.js'
import {
  endCommunityHunt,
  HUNT_END,
  HUNT_START,
  startCommunityHunt,
  startLiveLocation,
  stopLiveLocation,
  StopResult,
} from './liveLocation.js'
import { logger } from './logger.js'
import { stateHandler } from './state.js'
import { bot } from './telegram/bot.js'
import {
  escapeMarkdownV2,
  reply,
  replyAndDelete,
  sendMessage,
} from './telegram/messages.js'
import { BikeResponse, LiveLocation, State } from './types.js'

type CommandHandler = (ctx: Context, args: string[]) => Promise<void>
type BikeCommandHandler = (
  ctx: Context,
  bike: BikeResponse,
  args: string[],
) => Promise<void>

const BIKE_ID_REQUIRED = 'You need to provide a Bike ID.'
const BIKE_ID_AND_CODE_REQUIRED =
  'You need to provide a bike ID and a new lock code with at least 4 digits.'
const BIKE_NOT_FOUND = (bikeNumber: string): string =>
  `Bike with number ${bikeNumber} not found.`

const STOP_REPLIES: Record<StopResult, string> = {
  stopped: 'Live Location stopped.',
  not_running: 'There is no Live Location running.',
  cleanup_failed:
    'Live Location stopped, but the message could not be closed or unpinned. Please check it manually.',
}

const EXPECTED_DATE_FORMATS = [
  'dd.MM.yyyy',
  'dd.MM.yy',
  'd.M.yy',
  'd.M.yyyy',
  'dd.M.yy',
  'dd.M.yyyy',
  'd.MM.yy',
  'd.MM.yyyy',
]

const splitArgs = (text: string): string[] =>
  text
    .trim()
    .split(/\s+/)
    .filter((arg) => arg !== '')

const requireBikeNumber = async (
  ctx: Context,
  args: string[],
  usage = BIKE_ID_REQUIRED,
): Promise<string | undefined> => {
  const bikeNumber = /^\d{4}/.exec(args.at(0) ?? '')?.[0]
  if (bikeNumber === undefined) await replyAndDelete(ctx, usage)
  return bikeNumber
}

const requireBike = async (
  ctx: Context,
  args: string[],
  usage = BIKE_ID_REQUIRED,
): Promise<BikeResponse | undefined> => {
  const bikeNumber = await requireBikeNumber(ctx, args, usage)
  if (bikeNumber === undefined) return undefined

  const bike = await getBikeOrUndefined(bikeNumber)
  if (bike === undefined) await replyAndDelete(ctx, BIKE_NOT_FOUND(bikeNumber))
  return bike
}

// command() matches messages and channel posts alike, so every command is
// bound to the chats it is accepted in.
const onCommand = (
  chatIDs: number[],
  name: string,
  handler: CommandHandler,
): void => {
  bot.command(name, async (ctx, next) => {
    if (ctx.chatId === undefined || !chatIDs.includes(ctx.chatId)) {
      return next()
    }

    await handler(
      ctx,
      splitArgs(typeof ctx.match === 'string' ? ctx.match : ''),
    )
  })
}

const adminCommand = (name: string, handler: CommandHandler): void => {
  onCommand([ADMIN_CHAT_ID], name, handler)
}

// Bike commands are also accepted in the announcements channel and act on
// the bike named by their first argument.
const bikeCommand = (
  name: string,
  handler: BikeCommandHandler,
  usage = BIKE_ID_REQUIRED,
): void => {
  onCommand(
    [ADMIN_CHAT_ID, ADMIN_ANNOUNCEMENTS_CHANNEL_ID],
    name,
    async (ctx, args) => {
      const bike = await requireBike(ctx, args, usage)
      if (bike !== undefined) await handler(ctx, bike, args.slice(1))
    },
  )
}

const senderName = (ctx: Context): string =>
  ctx.channelPost?.author_signature ?? ctx.from?.first_name ?? ''

// Announced in the channel, unless the change was made there.
const confirmChange = async (ctx: Context, text: string): Promise<void> => {
  await replyAndDelete(ctx, text)

  if (ctx.chatId !== ADMIN_ANNOUNCEMENTS_CHANNEL_ID) {
    await sendMessage(ADMIN_ANNOUNCEMENTS_CHANNEL_ID, text)
  }
}

const lastLocationText = (loc: LiveLocation): string =>
  `The last location of this Live Location was at (${loc.lat}, ${loc.lng}) at ${loc.time.toFormat('dd-MM-yyyy HH:mm')}.`

// Links to private chats use the chat ID without its -100 prefix.
const messageLink = (chatID: number, msgID: number): string =>
  `https://t.me/c/${String(chatID).replace(/^-100/, '')}/${msgID}`

const listOrNone = (entries: string[]): string =>
  entries.length > 0 ? entries.join(', ') : '_None_'

const parseDate = (text: string): DateTime | undefined => {
  const format = EXPECTED_DATE_FORMATS.find(
    (f) => DateTime.fromFormat(text, f).isValid,
  )
  return format === undefined ? undefined : DateTime.fromFormat(text, format)
}

const followBike: CommandHandler = async (ctx, args) => {
  if ((await stateHandler.getLiveLocation()) != null) {
    await reply(
      ctx,
      'There is already one Live Location Tracking running. Telegram only allows one specific Live Location per user.',
    )
    return
  }

  const bike = await requireBike(ctx, args)
  if (bike === undefined) return

  if (!(await startLiveLocation(bike.bikeNumber))) {
    await reply(
      ctx,
      `Could not start sending live locations for bike ${bike.bikeNumber}.`,
    )
    return
  }

  await reply(
    ctx,
    `Sending of live locations for bike ${bike.bikeNumber} started\\. Send /stop to stop\\. Tracker MAC address: \`${bike.tracker.macAddress}\``,
    { parse_mode: 'MarkdownV2' },
  )
  logger.info({ bikeID: bike.bikeNumber }, 'Started following bike')
}

const stopFollowing: CommandHandler = async (ctx) => {
  const result = await stopLiveLocation()
  await reply(ctx, STOP_REPLIES[result])
}

const ping: CommandHandler = async (ctx) => {
  const liveLocation = await stateHandler.getLiveLocation()

  await reply(ctx, 'I am active in this chat.')

  if (liveLocation != null) {
    await reply(ctx, lastLocationText(liveLocation))
  }
}

const getTodos: CommandHandler = async (ctx) => {
  const toDos = await getToDos()

  await reply(
    ctx,
    toDos
      .map(
        (item) =>
          `*${item.bikeNumber}:*` +
          item.toDos
            .map(
              (todo) =>
                `\n • \`\\[${todo.priority}\\]\` ${escapeMarkdownV2(todo.description)}`,
            )
            .join(''),
      )
      .join('\n\n'),
    { parse_mode: 'MarkdownV2' },
  )
  logger.info('Fetched and sent todos')
}

const subscribe: CommandHandler = async (ctx, args) => {
  const bike = await requireBike(ctx, args)
  if (bike === undefined) return

  const location = bike.tracker.rawLocation

  if (
    !(await stateHandler.addSubscription(
      Number(bike.bikeNumber),
      location?.lat ?? null,
      location?.lng ?? null,
    ))
  ) {
    await reply(
      ctx,
      `Das Bike mit der Nummer ${bike.bikeNumber} ist bereits in der Liste der Subscriptions!`,
    )
    return
  }

  const position =
    location == null ?
      'Bisher ist keine Position bekannt. Sobald eine vorliegt, wird sie hier gemeldet.'
    : `Aktuelle Position:\n(${DateTime.fromISO(location.recordedAt).toFormat('HH:mm:ss – dd.MM.yy (ZZZZ)')})`

  await reply(
    ctx,
    `Bike mit der Nummer ${bike.bikeNumber} der Liste der Subscriptions hinzugefügt. Schreibe \`/unsubscribe ${bike.bikeNumber}\` zum Beenden. ${position}`,
    { parse_mode: 'Markdown' },
  )
  logger.info({ bikeID: bike.bikeNumber }, 'Subscribed to bike locations')
}

const unsubscribe: CommandHandler = async (ctx, args) => {
  const bikeNumber = await requireBikeNumber(ctx, args)
  if (bikeNumber === undefined) return

  if (!(await stateHandler.removeSubscription(Number(bikeNumber)))) {
    await reply(
      ctx,
      `Das Bike mit der Nummer ${bikeNumber} ist nicht in der Liste der Subscriptions!`,
    )
    return
  }

  await reply(
    ctx,
    `Bike mit der Nummer ${bikeNumber} aus der Liste der Subscriptions entfernt.`,
  )
  logger.info({ bikeID: bikeNumber }, 'Unsubscribed from bike locations')
}

const showState: CommandHandler = async (ctx) => {
  const currState: State = await stateHandler.getState()

  await reply(
    ctx,
    'Current state of the bot:\n\n' +
      'Live Location: ' +
      (currState.liveLocation != null ?
        `\`${currState.liveLocation.bikeNumber}\` _[Jump to message](${messageLink(ADMIN_CHAT_ID, currState.liveLocation.msgIDs.admin)})_`
      : '_None_') +
      // '\nRents: ' +
      // listOrNone(
      //   currState.rents.map(
      //     (rent) =>
      //       `\`${rent.bikeNumber}\` \\(Expiring: ![time](tg://time?unix=${DateTime.fromISO(rent.startedAt).plus({ hours: 6 }).toUnixInteger()}&format=r)\\)`,
      //   ),
      // ) +
      '\nSubscriptions: ' +
      listOrNone(
        currState.subscriptions.map((subscription) => `\`${subscription.id}\``),
      ),
    { parse_mode: 'MarkdownV2' },
  )

  if (currState.liveLocation != null) {
    await reply(ctx, lastLocationText(currState.liveLocation), {
      reply_parameters: { message_id: currState.liveLocation.msgIDs.admin },
    })
  }
}

const getCode: BikeCommandHandler = async (ctx, bike) => {
  const code = await getUnlockCodeOrUndefined(bike.bikeNumber)

  await replyAndDelete(
    ctx,
    code === undefined ?
      `There was an error while trying to get the unlock code of bike ${bike.bikeNumber}.`
    : `The code of bike ${bike.bikeNumber} is ${code}.`,
  )
}

const changeCode: BikeCommandHandler = async (ctx, bike, args) => {
  const code = args.at(0) ?? ''

  if (!/^\d{4,}$/.test(code)) {
    await replyAndDelete(ctx, BIKE_ID_AND_CODE_REQUIRED)
    return
  }

  const from = senderName(ctx)

  if (!(await setUnlockCode(bike.bikeNumber, from, code))) {
    await replyAndDelete(
      ctx,
      `There was an error while trying to update the unlock code for the lock of bike ${bike.bikeNumber}.`,
    )
    return
  }

  await confirmChange(
    ctx,
    `Unlock code for the lock of Bike ${bike.bikeNumber} successfully updated by ${from}.`,
  )
  logger.info(
    { bikeID: bike.bikeNumber, from },
    'Lock code successfully changed',
  )
}

const setAvailable = async (
  ctx: Context,
  bike: BikeResponse,
  available: boolean,
): Promise<void> => {
  const action = available ? 'enable' : 'disable'
  const from = senderName(ctx)

  if (!(await setAvailability(bike.bikeNumber, from, available))) {
    await replyAndDelete(
      ctx,
      `There was an error while trying to ${action} bike ${bike.bikeNumber}.`,
    )
    return
  }

  await confirmChange(
    ctx,
    `Bike ${bike.bikeNumber} successfully ${action}d by ${from}.`,
  )
  logger.info({ bikeID: bike.bikeNumber, from }, `Bike successfully ${action}d`)
}

const markInspected: BikeCommandHandler = async (ctx, bike, args) => {
  let date: DateTime = DateTime.now()
  const dateArg = args.at(0)

  if (dateArg !== undefined) {
    const parsed = parseDate(dateArg)

    if (parsed === undefined) {
      await replyAndDelete(
        ctx,
        `The provided Date ${dateArg} is not in a valid Date format. Please conform to DD.MM.YYYY.`,
      )
      return
    }
    date = parsed
  }

  const from = senderName(ctx)
  const lastInspection = date.toFormat('yyyy-LL-dd')

  if (
    !(await setBikeAttributes(bike.bikeNumber, from, {
      last_inspection: lastInspection,
    }))
  ) {
    await replyAndDelete(
      ctx,
      `There was an error while trying to update Bike ${bike.bikeNumber}.`,
    )
    return
  }

  await confirmChange(
    ctx,
    `Last Inspection for Bike ${bike.bikeNumber} successfully updated to ${lastInspection} by ${from}.`,
  )
  logger.info(
    { bikeID: bike.bikeNumber, from },
    'Last inspection successfully updated',
  )
}

const onHuntButton = async (ctx: Context, next: NextFn): Promise<void> => {
  if (ctx.chatId !== ADMIN_CHAT_ID) return next()

  await ctx.answerCallbackQuery()

  const action = ctx.callbackQuery?.data
  if (action === HUNT_START) await startCommunityHunt()
  else if (action === HUNT_END) await endCommunityHunt()
}

export const registerCommands = (): void => {
  adminCommand('follow_bike', followBike)
  adminCommand('stop', stopFollowing)
  adminCommand('ping', ping)
  adminCommand('get_todos', getTodos)
  adminCommand('subscribe', subscribe)
  adminCommand('unsubscribe', unsubscribe)
  adminCommand('get_state', showState)

  bikeCommand('get_code', getCode)
  bikeCommand('change_code', changeCode, BIKE_ID_AND_CODE_REQUIRED)
  bikeCommand('enable', (ctx, bike) => setAvailable(ctx, bike, true))
  bikeCommand('disable', (ctx, bike) => setAvailable(ctx, bike, false))
  bikeCommand('inspected', markInspected)

  bot.on('callback_query', onHuntButton)
}
