import { DateTime } from 'luxon'
import TelegramBot, { Message, SendMessageParams } from 'node-telegram-bot-api'
import { getBikeOrUndefined } from './api/eselApi.js'
import { logger } from './api/logger.js'
import { fetchWikiAttachment, fetchWikiDocumentList } from './api/wikiApi.js'
import {
  BikeResponseBeta,
  getBikeOrUndefinedBeta,
  getToDosBeta,
} from './beta.js'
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
import {
  BikeResponse,
  DocumentDataResponse,
  DocumentListResponse,
  LiveLocation,
  State,
  TrackerResponse,
} from './types.js'

export const bot: TelegramBot = new TelegramBot(BOT_TOKEN, { polling: true })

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
const onAdminCommand = (
  command: string,
  handler: (msg: Message, args: string[]) => Promise<void>,
): void => {
  bot.onText(new RegExp(`^/${command}\\b(.*)`), async (msg, match) => {
    if (msg.chat.id !== ADMIN_CHAT) return

    try {
      await handler(msg, splitArgs(match?.[1]))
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
  ['repaired', 'repair'],
])

const apiEventCommands = new Map([
  ['get_code', 'getLockCode'],
  ['change_code', 'changeLockCode'],
  ['rent', 'startRent'],
  ['finish_rent', 'finishRent'],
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

bot.on('channel_post', async (msg) => {
  try {
    if (
      msg.chat.id !== Number(ADMIN_ANNOUNCEMENTS_CHANNEL_ID) ||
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

  const bike: BikeResponseBeta | undefined =
    await getBikeOrUndefinedBeta(bikeID)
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
    await bot.stopMessageLiveLocation({
      chat_id: ADMIN_CHAT_ID,
      message_id: liveLocation.msgIDs.admin,
    })

    await bot.unpinChatMessage(ADMIN_CHAT_ID, {
      message_id: liveLocation.msgIDs.admin,
    })

    if (COMMUNITY_HUNT_ENABLED && liveLocation.msgIDs.community != null) {
      await bot.stopMessageLiveLocation({
        chat_id: COMMUNITY_HUNT_CHAT_ID,
        message_id: liveLocation.msgIDs.community,
      })

      await bot.unpinChatMessage(COMMUNITY_HUNT_CHAT_ID, {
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
  const toDos = await getToDosBeta()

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

  const bike: BikeResponseBeta | undefined =
    await getBikeOrUndefinedBeta(bikeID)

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

  if ((await getBikeOrUndefinedBeta(bikeID)) === undefined) {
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
      '\nRents: ' +
      listOrNone(
        currState.rents.map(
          (rent) =>
            `\`${rent.bikeNumber}\` \\(Expiring: ![time](tg://time?unix=${DateTime.fromISO(rent.startedAt).plus({ hours: 6 }).toUnixInteger()}&format=r)\\)`,
        ),
      ) +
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

const trackerMacAddress = (
  bike: BikeResponse | undefined,
): string | undefined => {
  const chosenTracker = coalesceTracker(bike)
  if (chosenTracker == undefined) return undefined

  const advertisementKey = /.*advertisement_key = "([^"]+)".*/.exec(
    chosenTracker.api_key,
  )?.[1]

  if (advertisementKey === undefined) return undefined

  const buffer = Buffer.from(advertisementKey, 'base64')
  if (buffer.length > 0) {
    buffer[0] |= 0xc0 // Sets the 2 most significant bits to 1
  }

  return (
    buffer
      .toString('hex')
      .slice(0, 12)
      .match(/.{2}/g)
      ?.join(':')
      .toUpperCase() ?? ''
  )
}

const startCommunityHunt = async (
  liveLocation: LiveLocation,
): Promise<void> => {
  await bot.editMessageReplyMarkup(huntKeyboard('end'), {
    message_id: liveLocation.msgIDs.admin,
    chat_id: ADMIN_CHAT_ID,
  })

  const bike: BikeResponse | undefined = await getBikeOrUndefined(
    liveLocation.bikeNumber,
  )
  const macAddress = trackerMacAddress(bike)
  const announcement =
    'Hallo liebe Esel\\-Community\\! Eure Hilfe ist gefragt, denn eines unserer Räder wurde gestohlen\\! Wir würden uns freuen, wenn Ihr uns helfen könntet, das Rad wiederzubeschaffen\\!' +
    (macAddress !== undefined ?
      `\nTracker\\-MAC\\-Adresse: \`${macAddress}\``
    : '')
  const huntMsgArgs = {
    message_thread_id: COMMUNITY_HUNT_THREAD_ID,
    parse_mode: 'MarkdownV2' as const,
  }

  if (bike?.wiki_link == null) {
    await bot.sendMessage(COMMUNITY_HUNT_CHAT_ID, announcement, huntMsgArgs)
  } else {
    const baseurl: string = bike.wiki_link.split('//')[1].split('/')[0]
    const bikeDocs: DocumentListResponse = await fetchWikiDocumentList(baseurl)
    const relevantBikeDoc: DocumentDataResponse | undefined =
      bikeDocs.data?.find((doc) => doc.title.includes(bike.bike_number))

    const imageMatch =
      relevantBikeDoc === undefined ? null : (
        /\!\[frontend\]\(\/api\/attachments\.redirect\?id=(.{8}-.{4}-.{4}-.{4}-.{12})\s*.*\)/.exec(
          relevantBikeDoc.text,
        )
      )

    if (imageMatch != null) {
      const image = await fetchWikiAttachment(baseurl, imageMatch[1])

      if (image != null) {
        await bot.sendPhoto(COMMUNITY_HUNT_CHAT_ID, image, {
          caption: announcement,
          ...huntMsgArgs,
        })
      }
    }
  }

  const communityMsg = await bot.sendLocation(
    COMMUNITY_HUNT_CHAT_ID,
    liveLocation.lat,
    liveLocation.lng,
    {
      live_period: parseInt('0x7FFFFFFF', 16),
      message_thread_id: COMMUNITY_HUNT_THREAD_ID,
    },
  )

  await stateHandler.setCommunityMessage(communityMsg.message_id)

  await bot.pinChatMessage(COMMUNITY_HUNT_CHAT_ID, communityMsg.message_id, {
    disable_notification: true,
  })
  logger.info('Community hunt started successfully')
}

const endCommunityHunt = async (liveLocation: LiveLocation): Promise<void> => {
  await bot.editMessageReplyMarkup(
    { inline_keyboard: [] },
    {
      message_id: liveLocation.msgIDs.admin,
      chat_id: ADMIN_CHAT_ID,
    },
  )

  const communityMsgID = liveLocation.msgIDs.community ?? undefined

  await bot.stopMessageLiveLocation({
    chat_id: COMMUNITY_HUNT_CHAT_ID,
    message_id: communityMsgID,
  })

  await bot.unpinChatMessage(COMMUNITY_HUNT_CHAT_ID, {
    message_id: communityMsgID,
  })

  await stateHandler.setCommunityMessage(null)
  logger.info('Community hunt ended successfully')
}

export const coalesceTracker = (
  bike: BikeResponse | undefined,
): TrackerResponse | undefined => {
  if (!bike || bike.trackers.length === 0) return undefined

  const trackers = bike.trackers.sort(
    (trackerA, trackerB) =>
      DateTime.fromISO(trackerB.last_reported).toMillis() -
      DateTime.fromISO(trackerA.last_reported).toMillis(),
  )
  const activeTrackers = trackers.filter(
    (tracker) => tracker.tracker_status === 'active',
  )

  let chosenTracker = trackers[0]

  if (activeTrackers.length > 0) {
    chosenTracker = activeTrackers[0]
  }

  return chosenTracker
}

bot.on('callback_query', async (query) => {
  try {
    const liveLocation = await stateHandler.getLiveLocation()
    if (liveLocation == null) return

    if (query.data === 'start_hunt') {
      await startCommunityHunt(liveLocation)
    } else if (query.data === 'end_hunt') {
      await endCommunityHunt(liveLocation)
    }
  } catch (err) {
    logger.error(
      { err, queryData: query.data },
      'Error handling callback query',
    )
  }
})
