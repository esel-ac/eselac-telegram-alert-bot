import { DateTime } from 'luxon'
import {
  ChatId,
  InlineKeyboardMarkup,
  InputFile,
  Message,
  SendLocationParams,
} from 'node-telegram-bot-api'
import {
  fetchBike,
  getBikeOrUndefined,
  getBikePhotoOrUndefined,
} from './api/eselApi.js'
import {
  ADMIN_CHAT_ID,
  COMMUNITY_HUNT_CHAT_ID,
  COMMUNITY_HUNT_ENABLED,
  COMMUNITY_HUNT_THREAD_ID,
} from './config.js'
import { logger } from './logger.js'
import { stateHandler } from './state.js'
import { bot } from './telegram/bot.js'
import { sendMessage } from './telegram/messages.js'
import { BikeResponse } from './types.js'

export const HUNT_START = 'start_hunt'
export const HUNT_END = 'end_hunt'

export type StopResult = 'stopped' | 'not_running' | 'cleanup_failed'

const UPDATE_INTERVAL_MS = 60 * 1000
const LIVE_PERIOD_INDEFINITELY = 0x7fffffff

let updateTimer: NodeJS.Timeout | null = null

const huntKeyboard = (
  huntRunning: boolean,
): InlineKeyboardMarkup | undefined => {
  if (!COMMUNITY_HUNT_ENABLED) return undefined

  return {
    inline_keyboard: [
      [
        huntRunning ?
          { text: 'End Community Hunt', callback_data: HUNT_END }
        : { text: 'Start Community Hunt', callback_data: HUNT_START },
      ],
    ],
  }
}

const locationOf = (
  bike: BikeResponse,
): { lat: number; lng: number; time: DateTime } => {
  const location = bike.tracker.rawLocation

  return {
    lat: location?.lat ?? 0,
    lng: location?.lng ?? 0,
    time: DateTime.fromISO(location?.recordedAt ?? ''),
  }
}

const sendLiveLocation = (
  chatID: ChatId,
  lat: number,
  lng: number,
  options: Pick<SendLocationParams, 'message_thread_id' | 'reply_markup'> = {},
): Promise<Message> =>
  bot.api.sendLocation({
    chat_id: chatID,
    latitude: lat,
    longitude: lng,
    live_period: LIVE_PERIOD_INDEFINITELY,
    ...options,
  })

const pinMessage = async (chatID: ChatId, msgID: number): Promise<void> => {
  await bot.api.pinChatMessage({
    chat_id: chatID,
    message_id: msgID,
    disable_notification: true,
  })
}

const closeLiveLocation = async (
  chatID: ChatId,
  msgID: number,
): Promise<void> => {
  await bot.api.stopMessageLiveLocation({ chat_id: chatID, message_id: msgID })
  await bot.api.unpinChatMessage({ chat_id: chatID, message_id: msgID })
}

// Bound to one bike: a run still in flight after tracking switched to
// another bike must not move that bike's messages.
const updateLiveLocation = async (bikeNumber: string): Promise<void> => {
  try {
    const bike = await fetchBike(bikeNumber)
    const liveLocation = await stateHandler.getLiveLocation()

    if (bike === undefined || liveLocation?.bikeNumber !== bikeNumber) return

    const { lat, lng, time } = locationOf(bike)
    if (lat === liveLocation.lat && lng === liveLocation.lng) return

    const huntMsgID = liveLocation.msgIDs.community

    await bot.api.editMessageLiveLocation({
      chat_id: ADMIN_CHAT_ID,
      message_id: liveLocation.msgIDs.admin,
      latitude: lat,
      longitude: lng,
      // Edits drop the keyboard unless it is sent again
      reply_markup: huntKeyboard(huntMsgID != null),
    })
    await stateHandler.updateLiveLocation(bikeNumber, lat, lng, time)

    if (huntMsgID != null) {
      await bot.api.editMessageLiveLocation({
        chat_id: COMMUNITY_HUNT_CHAT_ID,
        message_id: huntMsgID,
        latitude: lat,
        longitude: lng,
      })
    }
  } catch (err) {
    logger.error({ err, bikeNumber }, 'Error while updating live location')
  }
}

const stopUpdates = (): void => {
  if (updateTimer != null) {
    clearInterval(updateTimer)
    updateTimer = null
  }
}

const startUpdates = (bikeNumber: string): void => {
  stopUpdates()
  updateTimer = setInterval(updateLiveLocation, UPDATE_INTERVAL_MS, bikeNumber)
}

export const resumeLiveLocation = async (): Promise<void> => {
  const liveLocation = await stateHandler.getLiveLocation()
  if (liveLocation == null) return

  startUpdates(liveLocation.bikeNumber)
  await updateLiveLocation(liveLocation.bikeNumber)
}

export const startLiveLocation = async (
  bikeNumber: string,
): Promise<boolean> => {
  try {
    const bike = await fetchBike(bikeNumber)
    if (bike === undefined) return false

    const { lat, lng, time } = locationOf(bike)
    const msg = await sendLiveLocation(ADMIN_CHAT_ID, lat, lng, {
      reply_markup: huntKeyboard(false),
    })

    await stateHandler.startLiveLocation(
      bikeNumber,
      msg.message_id,
      lat,
      lng,
      time,
    )
    await pinMessage(ADMIN_CHAT_ID, msg.message_id)
    startUpdates(bikeNumber)
    return true
  } catch (err) {
    logger.error({ err, bikeNumber }, 'Error while starting live location')
    return false
  }
}

export const stopLiveLocation = async (): Promise<StopResult> => {
  const liveLocation = await stateHandler.getLiveLocation()
  if (liveLocation == null) return 'not_running'

  // Tear down tracking first: a failing Telegram call must not leave the
  // timer running or the state pointing at a dead live location.
  stopUpdates()
  await stateHandler.stopLiveLocation()

  try {
    await closeLiveLocation(ADMIN_CHAT_ID, liveLocation.msgIDs.admin)

    if (liveLocation.msgIDs.community != null) {
      await closeLiveLocation(
        COMMUNITY_HUNT_CHAT_ID,
        liveLocation.msgIDs.community,
      )
    }
  } catch (err) {
    logger.error({ err }, 'Failed to clean up live location messages')
    return 'cleanup_failed'
  }

  logger.info('Live location tracking stopped')
  return 'stopped'
}

export const startCommunityHunt = async (): Promise<void> => {
  const liveLocation = await stateHandler.getLiveLocation()
  if (liveLocation == null || liveLocation.msgIDs.community != null) return

  const bike = await getBikeOrUndefined(liveLocation.bikeNumber)
  const announcement =
    'Hallo liebe Esel\\-Community\\! Eure Hilfe ist gefragt, denn eines unserer Räder wurde gestohlen\\! Wir würden uns freuen, wenn Ihr uns helfen könntet, das Rad wiederzubeschaffen\\!' +
    (bike === undefined ? '' : (
      `\nTracker\\-MAC\\-Adresse: \`${bike.tracker.macAddress}\``
    ))
  const huntOptions = {
    message_thread_id: COMMUNITY_HUNT_THREAD_ID,
    parse_mode: 'MarkdownV2',
  }

  const photo = await getBikePhotoOrUndefined(liveLocation.bikeNumber)

  if (photo === undefined) {
    await sendMessage(COMMUNITY_HUNT_CHAT_ID, announcement, huntOptions)
  } else {
    await bot.api.sendPhoto({
      chat_id: COMMUNITY_HUNT_CHAT_ID,
      photo: new InputFile(photo),
      caption: announcement,
      ...huntOptions,
    })
  }

  const msg = await sendLiveLocation(
    COMMUNITY_HUNT_CHAT_ID,
    liveLocation.lat,
    liveLocation.lng,
    { message_thread_id: COMMUNITY_HUNT_THREAD_ID },
  )

  await stateHandler.setCommunityMessage(msg.message_id)
  await pinMessage(COMMUNITY_HUNT_CHAT_ID, msg.message_id)
  await bot.api.editMessageReplyMarkup({
    chat_id: ADMIN_CHAT_ID,
    message_id: liveLocation.msgIDs.admin,
    reply_markup: huntKeyboard(true),
  })
  logger.info('Community hunt started successfully')
}

export const endCommunityHunt = async (): Promise<void> => {
  const liveLocation = await stateHandler.getLiveLocation()
  const huntMsgID = liveLocation?.msgIDs.community
  if (liveLocation == null || huntMsgID == null) return

  await closeLiveLocation(COMMUNITY_HUNT_CHAT_ID, huntMsgID)
  await stateHandler.setCommunityMessage(null)
  await bot.api.editMessageReplyMarkup({
    chat_id: ADMIN_CHAT_ID,
    message_id: liveLocation.msgIDs.admin,
    reply_markup: huntKeyboard(false),
  })
  logger.info('Community hunt ended successfully')
}
