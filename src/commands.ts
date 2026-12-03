import { DateTime } from 'luxon'
import {
  Bot,
  InputFile,
  Message,
  SendMessageParams,
} from 'node-telegram-bot-api'
import {
  getBikeOrUndefined,
  getBikePhotoOrUndefined,
  getToDos,
} from './api/eselApi.js'
import { logger } from './api/logger.js'
import {
  ADMIN_ANNOUNCEMENTS_CHANNEL_ID,
  ADMIN_CHAT,
  ADMIN_CHAT_ID,
  BOT_TOKEN,
  COMMUNITY_HUNT_CHAT_ID,
  COMMUNITY_HUNT_ENABLED,
  COMMUNITY_HUNT_THREAD_ID,
} from './config.js'
import { stateHandler } from './state.js'
import { handleAPIEvent, handleBikeEvent } from './telegram/handlers.js'
import {
  escapeMarkdownV2,
  huntKeyboard,
  replyAndDelete,
  sendLiveLocation,
  sendMessage,
  startLiveLocationTimer,
  stopLiveLocationTimer,
} from './telegram/helpers.js'
import { BikeResponse, LiveLocation, State } from './types.js'

export const bot: Bot = new Bot(BOT_TOKEN)

bot.catch((err, ctx) => {
  logger.error(
    { err, updateID: ctx.update.update_id },
    'Unhandled error while processing update',
  )
})

const BIKE_ID_REQUIRED = 'You need to provide a Bike ID.'
const BIKE_ID_AND_CODE_REQUIRED =
  'You need to provide a bike ID and a new lock code with at least 4 digits.'
const BIKE_NOT_FOUND = (bikeID: string): string =>
  `Bike with number ${bikeID} not found.`

const splitArgs = (text = ''): string[] =>
  text
    .trim()
    .split(/\s+/)
    .filter((arg) => arg !== '')

const bikeIDOf = (arg: string | undefined): string | undefined =>
  /^\d{4}/.exec(arg ?? '')?.[0]

// Registers a command that is only accepted at the very start of a message in the admin chat.
// Other updates are passed on, as command() also matches the channel posts handled below.
const onAdminCommand = (
  command: string,
  handler: (msg: Message, args: string[]) => Promise<void>,
): void => {
  bot.command(command, async (ctx, next) => {
    const msg = ctx.message
    if (msg?.chat.id !== ADMIN_CHAT) return next()

    try {
      await handler(
        msg,
        splitArgs(typeof ctx.match === 'string' ? ctx.match : ''),
      )
    } catch (err) {
      logger.error({ err, command: `/${command}` }, 'Error in command handler')
    }
  })
}

const reply = async (
  msg: Message,
  text: string,
  args: Omit<SendMessageParams, 'chat_id' | 'text'> = {},
): Promise<void> => {
  await sendMessage(ADMIN_CHAT_ID, text, {
    reply_parameters: { message_id: msg.message_id },
    ...args,
  })
}

const requireBikeID = async (
  msg: Message,
  args: string[],
): Promise<string | undefined> => {
  const bikeID = bikeIDOf(args[0])

  if (bikeID === undefined) {
    await replyAndDelete(ADMIN_CHAT_ID, BIKE_ID_REQUIRED, msg.message_id)
  }

  return bikeID
}

const lastLocationText = (loc: LiveLocation): string =>
  `The last location of this Live Location was at (${loc.lat}, ${loc.lng}) at ${loc.time.toFormat('dd-MM-yyyy HH:mm')}.`

const bikeEventCommands = new Map([
  ['inspected', 'inspection'],
  // ['repaired', 'repair'],
])

const apiEventCommands = new Map([
  ['get_code', 'getLockCode'],
  ['change_code', 'changeLockCode'],
  // ['rent', 'startRent'],
  // ['finish_rent', 'finishRent'],
])

const channelCommands = new Set([
  '/inspected',
  '/repaired',
  '/get_code',
  '/change_code',
])

// Shared by the admin chat and the announcements channel, which accept the same commands.
const dispatchBikeCommand = async (
  command: string,
  chatID: string,
  msg: Message,
  args: string[],
): Promise<void> => {
  if (command === 'change_code') {
    if (bikeIDOf(args[0]) === undefined || !/^\d{4,}$/.test(args[1])) {
      await replyAndDelete(chatID, BIKE_ID_AND_CODE_REQUIRED, msg.message_id)
      return
    }
  } else if (bikeIDOf(args[0]) === undefined) {
    await replyAndDelete(chatID, BIKE_ID_REQUIRED, msg.message_id)
    return
  }

  const bikeEvent = bikeEventCommands.get(command)
  if (bikeEvent !== undefined) {
    await handleBikeEvent(bikeEvent, chatID, msg, args)
    return
  }

  const apiEvent = apiEventCommands.get(command)
  if (apiEvent !== undefined) {
    await handleAPIEvent(apiEvent, chatID, msg, args)
  }
}

for (const command of [
  ...bikeEventCommands.keys(),
  ...apiEventCommands.keys(),
]) {
  onAdminCommand(command, (msg, args) =>
    dispatchBikeCommand(command, ADMIN_CHAT_ID, msg, args),
  )
}

bot.on('channel_post', async (ctx) => {
  const msg = ctx.channelPost
  try {
    if (
      msg?.chat.id !== Number(ADMIN_ANNOUNCEMENTS_CHANNEL_ID) ||
      msg.text === undefined
    ) {
      return
    }

    const [command = '', ...args] = splitArgs(msg.text)
    if (!channelCommands.has(command)) return

    await dispatchBikeCommand(
      command.slice(1),
      ADMIN_ANNOUNCEMENTS_CHANNEL_ID,
      msg,
      args,
    )
  } catch (err) {
    logger.error(
      { err, event: 'channel_post' },
      'Error in channel post handler',
    )
  }
})

onAdminCommand('follow_bike', async (msg, args) => {
  if ((await stateHandler.getLiveLocation()) != null) {
    await sendMessage(
      ADMIN_CHAT_ID,
      'There is already one Live Location Tracking running. Telegram only allows one specific Live Location per user.',
    )
    return
  }

  const bikeID = await requireBikeID(msg, args)
  if (bikeID === undefined) return

  const bike: BikeResponse | undefined = await getBikeOrUndefined(bikeID)
  if (bike === undefined) {
    await sendMessage(ADMIN_CHAT_ID, BIKE_NOT_FOUND(bikeID))
    return
  }

  const started = await sendLiveLocation(
    Number(bikeID),
    true,
    COMMUNITY_HUNT_ENABLED ? { reply_markup: huntKeyboard('start') } : {},
  )

  if (!started) {
    await sendMessage(
      ADMIN_CHAT_ID,
      `Could not start sending live locations for bike ${bikeID}.`,
    )
    return
  }

  startLiveLocationTimer(Number(bikeID))

  await sendMessage(
    ADMIN_CHAT_ID,
    `Sending of live locations for bike ${bikeID} started\\. Send /stop to stop\\. Tracker MAC address: \`${bike.tracker.macAddress}\``,
    { parse_mode: 'MarkdownV2' },
  )
  logger.info({ bikeID }, 'Started following bike')
})

onAdminCommand('stop', async () => {
  const liveLocation = await stateHandler.getLiveLocation()

  if (liveLocation == null) {
    await sendMessage(ADMIN_CHAT_ID, 'There is no Live Location running.')
    return
  }

  // Tear down tracking first: a failing Telegram call must not leave the
  // timer running or the state pointing at a dead live location.
  stopLiveLocationTimer()
  await stateHandler.stopLiveLocation()

  try {
    await bot.api.stopMessageLiveLocation({
      chat_id: ADMIN_CHAT_ID,
      message_id: liveLocation.msgIDs.admin,
    })

    await bot.api.unpinChatMessage({
      chat_id: ADMIN_CHAT_ID,
      message_id: liveLocation.msgIDs.admin,
    })

    if (COMMUNITY_HUNT_ENABLED && liveLocation.msgIDs.community != null) {
      await bot.api.stopMessageLiveLocation({
        chat_id: COMMUNITY_HUNT_CHAT_ID,
        message_id: liveLocation.msgIDs.community,
      })

      await bot.api.unpinChatMessage({
        chat_id: COMMUNITY_HUNT_CHAT_ID,
        message_id: liveLocation.msgIDs.community,
      })
    }
  } catch (err) {
    logger.error({ err }, 'Failed to clean up live location messages')
    await sendMessage(
      ADMIN_CHAT_ID,
      'Live Location stopped, but the message could not be closed or unpinned. Please check it manually.',
    )
    return
  }

  await sendMessage(ADMIN_CHAT_ID, 'Live Location stopped.')
  logger.info('Live location tracking stopped')
})

onAdminCommand('ping', async (msg) => {
  const liveLocation = await stateHandler.getLiveLocation()

  await reply(msg, 'I am active in this chat.')

  if (liveLocation != null) {
    await reply(msg, lastLocationText(liveLocation))
  }
})

onAdminCommand('get_todos', async (msg) => {
  const toDos = await getToDos()

  await reply(
    msg,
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
    {
      parse_mode: 'MarkdownV2',
    },
  )
  logger.info('Fetched and sent todos')
})

onAdminCommand('subscribe', async (msg, args) => {
  const bikeID = await requireBikeID(msg, args)
  if (bikeID === undefined) return

  if (!(await stateHandler.addSubscription(Number(bikeID)))) {
    await reply(
      msg,
      `Das Bike mit der Nummer ${bikeID} ist bereits in der Liste der Subscriptions!`,
    )
    return
  }

  const bike: BikeResponse | undefined = await getBikeOrUndefined(bikeID)

  if (bike === undefined) {
    await replyAndDelete(ADMIN_CHAT_ID, BIKE_NOT_FOUND(bikeID), msg.message_id)
    return
  }

  await stateHandler.addSubscription(
    Number(bikeID),
    bike.tracker.rawLocation?.lat,
    bike.tracker.rawLocation?.lng,
  )

  await reply(
    msg,
    `Bike mit der Nummer ${bikeID} der Liste der Subscriptions hinzugefügt. Schreibe \`/unsubscribe ${bikeID}\` zum Beenden. Aktuelle Position:\n(${DateTime.fromISO(bike.tracker.rawLocation?.recordedAt ?? '').toFormat('HH:mm:ss – dd.MM.yy (ZZZZ)')})`,
    { parse_mode: 'Markdown' },
  )
  logger.info({ bikeID }, 'Subscribed to bike locations')
})

onAdminCommand('unsubscribe', async (msg, args) => {
  const bikeID = await requireBikeID(msg, args)
  if (bikeID === undefined) return

  if (!(await stateHandler.removeSubscription(Number(bikeID)))) {
    await reply(
      msg,
      `Das Bike mit der Nummer ${bikeID} ist nicht in der Liste der Subscriptions!`,
    )
    return
  }

  await reply(
    msg,
    `Bike mit der Nummer ${bikeID} aus der Liste der Subscriptions entfernt.`,
  )
  logger.info({ bikeID }, 'Unsubscribed from bike locations')
})

const setMuted = async (
  msg: Message,
  args: string[],
  mute: boolean,
): Promise<void> => {
  const bikeID = await requireBikeID(msg, args)
  if (bikeID === undefined) return

  if ((await stateHandler.isBikeMuted(bikeID)) === mute) {
    await reply(
      msg,
      mute ?
        `The Bike with ID ${bikeID} is already muted.`
      : `The Bike with ID ${bikeID} is not muted.`,
    )
    return
  }

  if ((await getBikeOrUndefined(bikeID)) === undefined) {
    await sendMessage(ADMIN_CHAT_ID, BIKE_NOT_FOUND(bikeID))
    return
  }

  await reply(
    msg,
    mute ?
      `Bike with ID ${bikeID} is now muted. The bot will no longer send alerts that affect ${bikeID} except bike subscriptions. Don’t forget to unmute it with \`/unmute ${bikeID}\`.`
    : `Bike with ID ${bikeID} is now no longer muted.`,
    { parse_mode: 'Markdown' },
  )

  if (mute) {
    await stateHandler.muteBike(bikeID)
  } else {
    await stateHandler.unmuteBike(bikeID)
  }

  logger.info({ bikeID }, mute ? 'Muted bike' : 'Unmuted bike')
}

onAdminCommand('mute', (msg, args) => setMuted(msg, args, true))
onAdminCommand('unmute', (msg, args) => setMuted(msg, args, false))

const listOrNone = (entries: string[]): string =>
  entries.length > 0 ? entries.join(', ') : '_None_'

onAdminCommand('get_state', async (msg) => {
  const currState: State = await stateHandler.getState()

  await reply(
    msg,
    'Current state of the bot:\n\n' +
      'Live Location: ' +
      (currState.liveLocation != null ?
        `\`${currState.liveLocation.bikeNumber}\` _[Jump to message](https://t.me/c/${ADMIN_CHAT_ID}/?${currState.liveLocation.msgIDs.admin})_`
      : '_None_') +
      '\nSubscriptions: ' +
      listOrNone(
        currState.subscriptions.map((subscription) => `\`${subscription.id}\``),
      ) +
      // '\nRents: ' +
      // listOrNone(
      //   currState.rents.map(
      //     (rent) =>
      //       `\`${rent.bikeNumber}\` \\(Expiring: ![time](tg://time?unix=${DateTime.fromISO(rent.startedAt).plus({ hours: 6 }).toUnixInteger()}&format=r)\\)`,
      //   ),
      // ) +
      '\nMuted bikes: ' +
      listOrNone(currState.mutedBikes.map((mutedBike) => `\`${mutedBike}\``)),
    { parse_mode: 'MarkdownV2' },
  )

  if (currState.liveLocation != null) {
    await sendMessage(ADMIN_CHAT_ID, lastLocationText(currState.liveLocation), {
      reply_parameters: { message_id: currState.liveLocation.msgIDs.admin },
    })
  }
})

const startCommunityHunt = async (
  liveLocation: LiveLocation,
): Promise<void> => {
  await bot.api.editMessageReplyMarkup({
    chat_id: ADMIN_CHAT_ID,
    message_id: liveLocation.msgIDs.admin,
    reply_markup: huntKeyboard('end'),
  })

  const bike: BikeResponse | undefined = await getBikeOrUndefined(
    liveLocation.bikeNumber,
  )
  const announcement =
    'Hallo liebe Esel\\-Community\\! Eure Hilfe ist gefragt, denn eines unserer Räder wurde gestohlen\\! Wir würden uns freuen, wenn Ihr uns helfen könntet, das Rad wiederzubeschaffen\\!' +
    `\nTracker\\-MAC\\-Adresse: \`${bike?.tracker.macAddress}\``

  const huntMsgArgs = {
    message_thread_id: COMMUNITY_HUNT_THREAD_ID,
    parse_mode: 'MarkdownV2' as const,
  }

  const image = await getBikePhotoOrUndefined(bike?.bikeNumber ?? '')

  if (image != undefined) {
    await bot.api.sendPhoto({
      chat_id: COMMUNITY_HUNT_CHAT_ID,
      photo: new InputFile(image),
      caption: announcement,
      ...huntMsgArgs,
    })
  }

  const communityMsg = await bot.api.sendLocation({
    chat_id: COMMUNITY_HUNT_CHAT_ID,
    latitude: liveLocation.lat,
    longitude: liveLocation.lng,
    live_period: parseInt('0x7FFFFFFF', 16),
    message_thread_id: COMMUNITY_HUNT_THREAD_ID,
  })

  await stateHandler.setCommunityMessage(communityMsg.message_id)

  await bot.api.pinChatMessage({
    chat_id: COMMUNITY_HUNT_CHAT_ID,
    message_id: communityMsg.message_id,
    disable_notification: true,
  })
  logger.info('Community hunt started successfully')
}

const endCommunityHunt = async (liveLocation: LiveLocation): Promise<void> => {
  await bot.api.editMessageReplyMarkup({
    chat_id: ADMIN_CHAT_ID,
    message_id: liveLocation.msgIDs.admin,
    reply_markup: { inline_keyboard: [] },
  })

  const communityMsgID = liveLocation.msgIDs.community ?? undefined

  await bot.api.stopMessageLiveLocation({
    chat_id: COMMUNITY_HUNT_CHAT_ID,
    message_id: communityMsgID,
  })

  await bot.api.unpinChatMessage({
    chat_id: COMMUNITY_HUNT_CHAT_ID,
    message_id: communityMsgID,
  })

  await stateHandler.setCommunityMessage(null)
  logger.info('Community hunt ended successfully')
}

bot.on('callback_query', async (ctx) => {
  const query = ctx.callbackQuery
  try {
    const liveLocation = await stateHandler.getLiveLocation()
    if (liveLocation == null) return

    if (query?.data === 'start_hunt') {
      await startCommunityHunt(liveLocation)
    } else if (query?.data === 'end_hunt') {
      await endCommunityHunt(liveLocation)
    }
  } catch (err) {
    logger.error(
      { err, queryData: query?.data },
      'Error handling callback query',
    )
  }
})
