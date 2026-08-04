import { configDotenv } from 'dotenv'
import { DateTime, Settings } from 'luxon'
import TelegramBot from 'node-telegram-bot-api'
import { getBikeOrUndefined } from './api/eselApi.js'
import { logger } from './api/logger.js'
import { fetchWikiDocumentList } from './api/wikiApi.js'
import { BikeResponseBeta, getBikeOrUndefinedBeta } from './beta.js'
import { stateHandler } from './state.js'
import { handleAPIEvent, handleBikeEvent } from './telegram/handlers.js'
import {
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
} from './types.js'

Settings.defaultZone = 'Europe/Berlin'
Settings.defaultLocale = 'de-DE'

configDotenv({ quiet: true })

const requiredEnvVars = [
  'BOT_TOKEN',
  'ADMIN_CHAT_ID',
  'ADMIN_ANNOUNCEMENTS_CHANNEL_ID',
  'COMMUNITY_HUNT',
  'COMMUNITY_HUNT_CHAT_ID',
  'COMMUNITY_HUNT_THREAD_ID',
  'WIKI_TOKEN',
  'ENDPOINT',
  'BETA_ENDPOINT',
  'BETA_ENDPOINT_WEBHOOK_SECRET',
  'ESEL_TOKEN',
  'BIKE_INSPECTION_THRESHOLD_DAYS',
  'TRACKER_OFFLINE_THRESHOLD_MINUTES',
  'USERS_TO_MENTION',
  'INSPECTION_ALERT',
  'POLLING_INTERVAL',
]

const missingVariables = []

for (const envVar of requiredEnvVars) {
  if (!process.env[envVar]) {
    missingVariables.push(envVar)
  }
}

if (missingVariables.length > 0) {
  for (const variable of missingVariables) {
    logger.fatal(`Missing required environment variable: ${variable}`)
  }
  process.exit(1)
}

export const bot: TelegramBot = new TelegramBot(process.env.BOT_TOKEN ?? '', {
  polling: true,
})

bot.onText(/^\/follow_bike\b(.*)/, async (msg, match) => {
  try {
    if (msg.chat.id === Number(process.env.ADMIN_CHAT_ID ?? '')) {
      const currState: State = await stateHandler.getState()

      if (currState.liveLocation != null) {
        await sendMessage(
          process.env.ADMIN_CHAT_ID ?? '',
          'There is already one Live Location Tracking running. Telegram only allows one specific Live Location per user.',
        )
        return
      }

      const bikeIDMatch = match?.[1]?.trim().match(/^\d{4}/)
      if (!bikeIDMatch) {
        await replyAndDelete(
          process.env.ADMIN_CHAT_ID ?? '',
          'You need to provide a Bike ID.',
          msg.message_id,
        )
        return
      }
      const bikeID = bikeIDMatch[0]

      const bike: BikeResponseBeta | undefined =
        await getBikeOrUndefinedBeta(bikeID)

      if (bike === undefined) {
        await sendMessage(
          process.env.ADMIN_CHAT_ID ?? '',
          `Bike with number ${bikeID} not found.`,
        )
      } else {
        const started = await sendLiveLocation(
          Number(bikeID),
          true,
          Number(process.env.COMMUNITY_HUNT) === 1 ?
            {
              reply_markup: {
                inline_keyboard: [
                  [
                    {
                      text: 'Start Community Hunt',
                      callback_data: 'start_hunt',
                    },
                  ],
                ],
              },
            }
          : {},
        )

        if (!started) {
          await sendMessage(
            process.env.ADMIN_CHAT_ID ?? '',
            `Could not start sending live locations for bike ${bikeID}.`,
          )
          return
        }

        startLiveLocationTimer(Number(bikeID))

        await sendMessage(
          process.env.ADMIN_CHAT_ID ?? '',
          `Sending of live locations for bike ${bikeID} started\\. Send /stop to stop\\. Tracker MAC address: \`${bike.tracker.macAddress}\``,
          { parse_mode: 'MarkdownV2' },
        )
        logger.info({ bikeID }, 'Started following bike')
      }
    }
  } catch (err) {
    logger.error({ err, command: '/follow_bike' }, 'Error in command handler')
  }
})

bot.onText(/^\/stop\b(.*)/, async (msg) => {
  try {
    if (msg.chat.id === Number(process.env.ADMIN_CHAT_ID)) {
      const currState: State = await stateHandler.getState()

      if (currState.liveLocation == null) {
        await sendMessage(
          process.env.ADMIN_CHAT_ID ?? '',
          'There is no Live Location running.',
        )
      } else {
        // Tear down tracking first: a failing Telegram call must not leave the
        // timer running or the state pointing at a dead live location.
        stopLiveLocationTimer()
        await stateHandler.stopLiveLocation()

        try {
          await bot.stopMessageLiveLocation({
            chat_id: process.env.ADMIN_CHAT_ID,
            message_id: currState.liveLocation.msgIDs.admin,
          })

          await bot.unpinChatMessage(process.env.ADMIN_CHAT_ID ?? '', {
            message_id: currState.liveLocation.msgIDs.admin,
          })

          if (
            Number(process.env.COMMUNITY_HUNT) === 1 &&
            currState.liveLocation.msgIDs.community != null
          ) {
            await bot.stopMessageLiveLocation({
              chat_id: process.env.COMMUNITY_HUNT_CHAT_ID,
              message_id: currState.liveLocation.msgIDs.community,
            })

            await bot.unpinChatMessage(
              process.env.COMMUNITY_HUNT_CHAT_ID ?? '',
              { message_id: currState.liveLocation.msgIDs.community },
            )
          }
        } catch (err) {
          logger.error({ err }, 'Failed to clean up live location messages')
          await sendMessage(
            process.env.ADMIN_CHAT_ID ?? '',
            'Live Location stopped, but the message could not be closed or unpinned. Please check it manually.',
          )
          return
        }

        await sendMessage(
          process.env.ADMIN_CHAT_ID ?? '',
          'Live Location stopped.',
        )
        logger.info('Live location tracking stopped')
      }
    }
  } catch (err) {
    logger.error({ err, command: '/stop' }, 'Error in command handler')
  }
})

bot.onText(/^\/ping\b(.*)/, async (msg) => {
  try {
    if (msg.chat.id === Number(process.env.ADMIN_CHAT_ID)) {
      const currState: State = await stateHandler.getState()

      await sendMessage(
        process.env.ADMIN_CHAT_ID ?? '',
        'I am active in this chat.',
        {
          reply_parameters: { message_id: msg.message_id },
        },
      )

      if (currState.liveLocation != null) {
        const currLoc: LiveLocation = currState.liveLocation
        await sendMessage(
          process.env.ADMIN_CHAT_ID ?? '',
          `The last location of this Live Location was at (${currLoc.lat}, ${currLoc.lng}) at ${currLoc.time.toFormat('dd-MM-yyyy HH:mm')}.`,
          { reply_parameters: { message_id: msg.message_id } },
        )
      }
    }
  } catch (err) {
    logger.error({ err, command: '/ping' }, 'Error in command handler')
  }
})

bot.on('channel_post', async (msg) => {
  try {
    if (
      msg.chat.id === Number(process.env.ADMIN_ANNOUNCEMENTS_CHANNEL_ID) &&
      msg.text !== undefined
    ) {
      const args = msg.text.trim().split(/\s+/)
      const command = args[0]
      const bikeID = /^\d{4}/.exec(args[1])?.[0]

      if (
        ['/inspected', '/repaired', '/get_code', '/change_code'].includes(
          command,
        )
      ) {
        if (!bikeID) {
          if (command === '/change_code') {
            await replyAndDelete(
              process.env.ADMIN_ANNOUNCEMENTS_CHANNEL_ID ?? '',
              'You need to provide a bike ID and a new lock code with at least 4 digits.',
              msg.message_id,
            )
          } else {
            await replyAndDelete(
              process.env.ADMIN_ANNOUNCEMENTS_CHANNEL_ID ?? '',
              'You need to provide a bike ID.',
              msg.message_id,
            )
          }
          return
        }

        if (command === '/change_code') {
          const code = args[2]
          if (!/^\d{4,}$/.exec(code)) {
            await replyAndDelete(
              process.env.ADMIN_ANNOUNCEMENTS_CHANNEL_ID ?? '',
              'You need to provide a bike ID and a new lock code with at least 4 digits.',
              msg.message_id,
            )
            return
          }
          await handleAPIEvent(
            'changeLockCode',
            process.env.ADMIN_ANNOUNCEMENTS_CHANNEL_ID,
            msg,
          )
        } else if (command === '/get_code') {
          await handleAPIEvent(
            'getLockCode',
            process.env.ADMIN_ANNOUNCEMENTS_CHANNEL_ID,
            msg,
          )
        } else if (command === '/inspected') {
          await handleBikeEvent(
            'inspection',
            process.env.ADMIN_ANNOUNCEMENTS_CHANNEL_ID,
            msg,
          )
        } else if (command === '/repaired') {
          await handleBikeEvent(
            'repair',
            process.env.ADMIN_ANNOUNCEMENTS_CHANNEL_ID,
            msg,
          )
        }
      }
    }
  } catch (err) {
    logger.error(
      { err, event: 'channel_post' },
      'Error in channel post handler',
    )
  }
})

bot.onText(/^\/repaired\b(.*)/, async (msg, match) => {
  try {
    if (msg.chat.id === Number(process.env.ADMIN_CHAT_ID)) {
      if (!match?.[1]?.trim().match(/^\d{4}/)) {
        await replyAndDelete(
          process.env.ADMIN_CHAT_ID ?? '',
          'You need to provide a Bike ID.',
          msg.message_id,
        )
        return
      }
      await handleBikeEvent('repair', process.env.ADMIN_CHAT_ID, msg)
    }
  } catch (err) {
    logger.error({ err, command: '/repaired' }, 'Error in command handler')
  }
})

bot.onText(/^\/inspected\b(.*)/, async (msg, match) => {
  try {
    if (msg.chat.id === Number(process.env.ADMIN_CHAT_ID)) {
      if (!match?.[1]?.trim().match(/^\d{4}/)) {
        await replyAndDelete(
          process.env.ADMIN_CHAT_ID ?? '',
          'You need to provide a Bike ID.',
          msg.message_id,
        )
        return
      }
      await handleBikeEvent('inspection', process.env.ADMIN_CHAT_ID, msg)
    }
  } catch (err) {
    logger.error({ err, command: '/inspected' }, 'Error in command handler')
  }
})

bot.onText(/^\/change_code\b(.*)/, async (msg, match) => {
  try {
    if (msg.chat.id === Number(process.env.ADMIN_CHAT_ID)) {
      const args = match?.[1]?.trim().split(/\s+/)
      if (!args?.[0]?.match(/^\d{4}/) || !/^\d{4,}$/.exec(args[1])) {
        await replyAndDelete(
          process.env.ADMIN_CHAT_ID ?? '',
          'You need to provide a bike ID and a new lock code with at least 4 digits.',
          msg.message_id,
        )
        return
      }
      await handleAPIEvent('changeLockCode', process.env.ADMIN_CHAT_ID, msg)
    }
  } catch (err) {
    logger.error({ err, command: '/change_code' }, 'Error in command handler')
  }
})

bot.onText(/^\/get_code\b(.*)/, async (msg, match) => {
  try {
    if (msg.chat.id === Number(process.env.ADMIN_CHAT_ID)) {
      if (!match?.[1]?.trim().match(/^\d{4}/)) {
        await replyAndDelete(
          process.env.ADMIN_CHAT_ID ?? '',
          'You need to provide a Bike ID.',
          msg.message_id,
        )
        return
      }
      await handleAPIEvent('getLockCode', process.env.ADMIN_CHAT_ID, msg)
    }
  } catch (err) {
    logger.error({ err, command: '/get_code' }, 'Error in command handler')
  }
})

bot.onText(/^\/get_todos\b(.*)/, async (msg) => {
  try {
    // only in Chat, not Channel
    if (msg.chat.id === Number(process.env.ADMIN_CHAT_ID)) {
      const allDocs: DocumentListResponse = await fetchWikiDocumentList(
        'wiki.esel.ac',
        process.env.WIKI_TOKEN ?? '',
      )

      const toDoDocument = allDocs.data?.find((document) =>
        document.title.toLowerCase().includes('todos'),
      )

      if (toDoDocument !== undefined) {
        await sendMessage(
          process.env.ADMIN_CHAT_ID ?? '',
          '```markdown\n' +
            toDoDocument.text.replace(/\[(.+)\]\(.*?\)/g, '$1') +
            '```',
          {
            reply_parameters: { message_id: msg.message_id },
            parse_mode: 'MarkdownV2',
          },
        )
        logger.info('Fetched and sent todos from wiki')
      }
    }
  } catch (err) {
    logger.error({ err, command: '/get_todos' }, 'Error in command handler')
  }
})

bot.onText(/^\/subscribe\b(.*)/, async (msg, match) => {
  try {
    if (msg.chat.id === Number(process.env.ADMIN_CHAT_ID)) {
      const bikeIDMatch = match?.[1]?.trim().match(/^\d{4}/)

      if (!bikeIDMatch) {
        await replyAndDelete(
          process.env.ADMIN_CHAT_ID ?? '',
          'You need to provide a Bike ID.',
          msg.message_id,
        )
        return
      }
      const bikeID = bikeIDMatch[0]

      if (!(await stateHandler.addSubscription(Number(bikeID)))) {
        await sendMessage(
          process.env.ADMIN_CHAT_ID ?? '',
          `Das Bike mit der Nummer ${bikeID} ist bereits in der Liste der Subscriptions!`,
          { reply_parameters: { message_id: msg.message_id } },
        )
        return
      }

      const bike: BikeResponseBeta | undefined =
        await getBikeOrUndefinedBeta(bikeID)

      if (bike === undefined) {
        await replyAndDelete(
          process.env.ADMIN_CHAT_ID ?? '',
          `Bike with number ${bikeID} not found.`,
          msg.message_id,
        )
      } else {
        await stateHandler.addSubscription(
          Number(bikeID),
          bike.tracker.rawLocation?.lat,
          bike.tracker.rawLocation?.lng,
        )

        await sendMessage(
          process.env.ADMIN_CHAT_ID ?? '',
          `Bike mit der Nummer ${bikeID} der Liste der Subscriptions hinzugefügt. Schreibe \`/unsubscribe ${bikeID}\` zum Beenden. Aktuelle Position:\n(${DateTime.fromISO(bike.tracker.rawLocation?.recordedAt ?? '').toFormat('HH:mm:ss – dd.MM.yy (ZZZZ)')})`,
          {
            reply_parameters: { message_id: msg.message_id },
            parse_mode: 'Markdown',
          },
        )
        logger.info({ bikeID }, 'Subscribed to bike locations')
      }
    }
  } catch (err) {
    logger.error({ err, command: '/subscribe' }, 'Error in command handler')
  }
})

bot.onText(/^\/unsubscribe\b(.*)/, async (msg, match) => {
  try {
    if (msg.chat.id === Number(process.env.ADMIN_CHAT_ID)) {
      const bikeIDMatch = match?.[1]?.trim().match(/^\d{4}/)
      if (!bikeIDMatch) {
        await replyAndDelete(
          process.env.ADMIN_CHAT_ID ?? '',
          'You need to provide a Bike ID.',
          msg.message_id,
        )
        return
      }
      const bikeID = bikeIDMatch[0]

      if (!(await stateHandler.removeSubscription(Number(bikeID)))) {
        await sendMessage(
          process.env.ADMIN_CHAT_ID ?? '',
          `Das Bike mit der Nummer ${bikeID} ist nicht in der Liste der Subscriptions!`,
          { reply_parameters: { message_id: msg.message_id } },
        )
        return
      }

      await sendMessage(
        process.env.ADMIN_CHAT_ID ?? '',
        `Bike mit der Nummer ${bikeID} aus der Liste der Subscriptions entfernt.`,
        { reply_parameters: { message_id: msg.message_id } },
      )
      logger.info({ bikeID }, 'Unsubscribed from bike locations')
    }
  } catch (err) {
    logger.error({ err, command: '/unsubscribe' }, 'Error in command handler')
  }
})

bot.onText(/^\/rent\b(.*)/, async (msg, match) => {
  try {
    if (msg.chat.id === Number(process.env.ADMIN_CHAT_ID)) {
      if (!match?.[1]?.trim().match(/^\d{4}/)) {
        await replyAndDelete(
          process.env.ADMIN_CHAT_ID ?? '',
          'You need to provide a Bike ID.',
          msg.message_id,
        )
        return
      }
      await handleAPIEvent('startRent', process.env.ADMIN_CHAT_ID, msg)
    }
  } catch (err) {
    logger.error({ err, command: '/rent' }, 'Error in command handler')
  }
})

bot.onText(/^\/finish_rent\b(.*)/, async (msg, match) => {
  try {
    if (msg.chat.id === Number(process.env.ADMIN_CHAT_ID)) {
      if (!match?.[1]?.trim().match(/^\d{4}/)) {
        await replyAndDelete(
          process.env.ADMIN_CHAT_ID ?? '',
          'You need to provide a Bike ID.',
          msg.message_id,
        )
        return
      }
      await handleAPIEvent('finishRent', process.env.ADMIN_CHAT_ID, msg)
    }
  } catch (err) {
    logger.error({ err, command: '/finish_rent' }, 'Error in command handler')
  }
})

bot.onText(/^\/mute\b(.*)/, async (msg, match) => {
  try {
    if (msg.chat.id === Number(process.env.ADMIN_CHAT_ID ?? '')) {
      const bikeIDMatch = match?.[1]?.trim().match(/^\d{4}/)
      if (!bikeIDMatch) {
        await replyAndDelete(
          process.env.ADMIN_CHAT_ID ?? '',
          'You need to provide a Bike ID.',
          msg.message_id,
        )
        return
      }
      const bikeID = bikeIDMatch[0]

      if (await stateHandler.isBikeMuted(bikeID)) {
        await sendMessage(
          process.env.ADMIN_CHAT_ID ?? '',
          `The Bike with ID ${bikeID} is already muted.`,
          { reply_parameters: { message_id: msg.message_id } },
        )
        return
      }

      const bike: BikeResponseBeta | undefined =
        await getBikeOrUndefinedBeta(bikeID)

      if (bike === undefined) {
        await sendMessage(
          process.env.ADMIN_CHAT_ID ?? '',
          `Bike with number ${bikeID} not found.`,
        )
      } else {
        await sendMessage(
          process.env.ADMIN_CHAT_ID ?? '',
          `Bike with ID ${bikeID} is now muted. The bot will no longer send alerts that affect ${bikeID} except bike subscriptions. Don’t forget to unmute it with \`/unmute ${bikeID}\`.`,
          {
            reply_parameters: { message_id: msg.message_id },
            parse_mode: 'Markdown',
          },
        )

        await stateHandler.muteBike(bikeID)

        logger.info({ bikeID }, 'Muted bike')
      }
    }
  } catch (err) {
    logger.error({ err, command: '/mute' }, 'Error in command handler')
  }
})

bot.onText(/^\/unmute\b(.*)/, async (msg, match) => {
  try {
    if (msg.chat.id === Number(process.env.ADMIN_CHAT_ID ?? '')) {
      const bikeIDMatch = match?.[1]?.trim().match(/^\d{4}/)
      if (!bikeIDMatch) {
        await replyAndDelete(
          process.env.ADMIN_CHAT_ID ?? '',
          'You need to provide a Bike ID.',
          msg.message_id,
        )
        return
      }
      const bikeID = bikeIDMatch[0]

      if (!(await stateHandler.isBikeMuted(bikeID))) {
        await sendMessage(
          process.env.ADMIN_CHAT_ID ?? '',
          `The Bike with ID ${bikeID} is not muted.`,
          { reply_parameters: { message_id: msg.message_id } },
        )
        return
      }

      const bike: BikeResponseBeta | undefined =
        await getBikeOrUndefinedBeta(bikeID)

      if (bike === undefined) {
        await sendMessage(
          process.env.ADMIN_CHAT_ID ?? '',
          `Bike with number ${bikeID} not found.`,
        )
      } else {
        await sendMessage(
          process.env.ADMIN_CHAT_ID ?? '',
          `Bike with ID ${bikeID} is now no longer muted.`,
          {
            reply_parameters: { message_id: msg.message_id },
            parse_mode: 'Markdown',
          },
        )

        await stateHandler.unmuteBike(bikeID)

        logger.info({ bikeID }, 'Unmuted bike')
      }
    }
  } catch (err) {
    logger.error({ err, command: '/unmute' }, 'Error in command handler')
  }
})

bot.onText(/^\/get_state\b(.*)/, async (msg) => {
  try {
    if (msg.chat.id === Number(process.env.ADMIN_CHAT_ID)) {
      const currState: State = await stateHandler.getState()

      await sendMessage(
        process.env.ADMIN_CHAT_ID ?? '',
        'Current state of the bot:\n\n' +
          'Live Location: ' +
          (currState.liveLocation != null ?
            `\`${currState.liveLocation.bikeNumber}\` _[Jump to message](https://t.me/c/${process.env.ADMIN_CHAT_ID}/?${currState.liveLocation.msgIDs.admin})_`
          : '_None_') +
          '\nSubscriptions: ' +
          (currState.subscriptions.length > 0 ?
            currState.subscriptions
              .map((subscription) => `\`${subscription.id}\``)
              .join(', ')
          : '_None_') +
          '\nRents: ' +
          (currState.rents.length > 0 ?
            currState.rents
              .map(
                (rent) =>
                  `\`${rent.bikeNumber}\` \\(Expiring: ![time](tg://time?unix=${DateTime.fromISO(rent.startedAt).plus({ hours: 6 }).toUnixInteger()}&format=r)\\)`,
              )
              .join(', ')
          : '_None_') +
          '\nMuted bikes: ' +
          (currState.mutedBikes.length > 0 ?
            currState.mutedBikes
              .map((mutedBike) => `\`${mutedBike}\``)
              .join(', ')
          : '_None_'),
        {
          reply_parameters: { message_id: msg.message_id },
          parse_mode: 'MarkdownV2',
        },
      )

      if (currState.liveLocation != null) {
        const currLoc: LiveLocation = currState.liveLocation
        await sendMessage(
          process.env.ADMIN_CHAT_ID ?? '',
          `The last location of this Live Location was at (${currLoc.lat}, ${currLoc.lng}) at ${currLoc.time.toFormat('dd-MM-yyyy HH:mm')}.`,
          { reply_parameters: { message_id: currLoc.msgIDs.admin } },
        )
      }
    }
  } catch (err) {
    logger.error({ err, command: '/get_state' }, 'Error in command handler')
  }
})

bot.on('callback_query', async (query) => {
  const currState: State = await stateHandler.getState()
  try {
    if (query.data === 'start_hunt') {
      await bot.editMessageReplyMarkup(
        {
          inline_keyboard: [
            [
              {
                text: 'End Community Hunt',
                callback_data: 'end_hunt',
              },
            ],
          ],
        },
        {
          message_id: currState.liveLocation?.msgIDs.admin,
          chat_id: process.env.ADMIN_CHAT_ID,
        },
      )
      const bike: BikeResponse | undefined = await getBikeOrUndefined(
        currState.liveLocation?.bikeNumber ?? '',
      )

      let macAdressString = ''
      const advertisementKey = /.*advertisement_key = "([^"]+)".*/.exec(
        bike?.trackers[0].api_key ?? '',
      )?.[1]

      if (advertisementKey != undefined && advertisementKey !== '') {
        const buffer = Buffer.from(advertisementKey, 'base64')
        if (buffer.length > 0) {
          buffer[0] |= 0xc0 // Sets the 2 most significant bits to 1
        }
        macAdressString =
          buffer
            .toString('hex')
            .slice(0, 12)
            .match(/.{2}/g)
            ?.join(':')
            .toUpperCase() ?? ''
      }

      if (bike?.wiki_link != null) {
        const baseurl: string = bike.wiki_link.split('//')[1].split('/')[0]
        const bikeDocs: DocumentListResponse = await fetchWikiDocumentList(
          baseurl,
          process.env.WIKI_TOKEN ?? '',
        )

        const relevantBikeDoc: DocumentDataResponse | undefined =
          bikeDocs.data?.find((doc) => doc.title.includes(bike.bike_number))

        const imageRegex =
          /\!\[frontend\]\(\/api\/attachments\.redirect\?id=(.{8}-.{4}-.{4}-.{4}-.{12})\s*.*\)/

        if (relevantBikeDoc !== undefined) {
          const relevantBikeDocText: string = relevantBikeDoc.text

          const imageMatch = imageRegex.exec(relevantBikeDocText)

          if (imageMatch != null) {
            const image = await fetch(
              'https://' +
                baseurl +
                '/api/attachments.redirect?id=' +
                imageMatch[1],
              {
                method: 'GET',
                headers: {
                  Authorization: 'Bearer ' + (process.env.WIKI_TOKEN ?? ''),
                },
              },
            )
            if (image.ok && image.status === 200) {
              const buffer = await image.arrayBuffer()

              await bot.sendPhoto(
                process.env.COMMUNITY_HUNT_CHAT_ID ?? 0,
                Buffer.from(buffer),
                {
                  caption:
                    'Hallo liebe Esel\\-Community\\! Eure Hilfe ist gefragt, denn eines unserer Räder wurde gestohlen\\! Wir würden uns freuen, wenn Ihr uns helfen könntet, das Rad wiederzubeschaffen\\!' +
                    (advertisementKey != undefined ?
                      `\nTracker\\-MAC\\-Adresse: \`${macAdressString}\``
                    : ''),
                  message_thread_id: Number(
                    process.env.COMMUNITY_HUNT_THREAD_ID,
                  ),
                  parse_mode: 'MarkdownV2',
                },
              )
            }
          }
        }
      } else {
        await bot.sendMessage(
          process.env.COMMUNITY_HUNT_CHAT_ID ?? '',
          'Hallo liebe Esel\\-Community\\! Eure Hilfe ist gefragt, denn eines unserer Räder wurde gestohlen\\! Wir würden uns freuen, wenn Ihr uns helfen könntet, das Rad wiederzubeschaffen\\!' +
            (advertisementKey != undefined ?
              `\nTracker\\-MAC\\-Adresse: \`${macAdressString}\``
            : ''),
          {
            message_thread_id: Number(process.env.COMMUNITY_HUNT_THREAD_ID),
            parse_mode: 'MarkdownV2',
          },
        )
      }

      const communityMsg = await bot.sendLocation(
        process.env.COMMUNITY_HUNT_CHAT_ID ?? 0,
        currState.liveLocation?.lat ?? 0,
        currState.liveLocation?.lng ?? 0,
        {
          live_period: parseInt('0x7FFFFFFF', 16),
          message_thread_id: Number(process.env.COMMUNITY_HUNT_THREAD_ID),
        },
      )

      await stateHandler.setCommunityMessage(communityMsg.message_id)

      await bot.pinChatMessage(
        process.env.COMMUNITY_HUNT_CHAT_ID ?? 0,
        communityMsg.message_id,
        { disable_notification: true },
      )
      logger.info('Community hunt started successfully')
    } else if (query.data === 'end_hunt') {
      await bot.editMessageReplyMarkup(
        {
          inline_keyboard: [],
        },
        {
          message_id: currState.liveLocation?.msgIDs.admin,
          chat_id: process.env.ADMIN_CHAT_ID,
        },
      )
      await bot.stopMessageLiveLocation({
        chat_id: process.env.COMMUNITY_HUNT_CHAT_ID,
        message_id: currState.liveLocation?.msgIDs.community ?? undefined,
      })

      await bot.unpinChatMessage(process.env.COMMUNITY_HUNT_CHAT_ID ?? '', {
        message_id: currState.liveLocation?.msgIDs.community ?? undefined,
      })

      await stateHandler.setCommunityMessage(null)
      logger.info('Community hunt ended successfully')
    }
  } catch (err) {
    logger.error(
      { err, queryData: query.data },
      'Error handling callback query',
    )
  }
})
