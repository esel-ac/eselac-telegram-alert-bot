import { DateTime } from 'luxon'
import {
  ChatId,
  InlineKeyboardMarkup,
  Message,
  SendMessageParams,
} from 'node-telegram-bot-api'
import { fetchBikes } from '../api/eselApi.js'
import { logger } from '../api/logger.js'
import { bot } from '../commands.js'
import {
  ADMIN_ANNOUNCEMENTS_CHANNEL_ID,
  ADMIN_CHAT_ID,
  COMMUNITY_HUNT_CHAT_ID,
} from '../config.js'
import { stateHandler } from '../state.js'
import { BikeResponse, State } from '../types.js'

const TELEGRAM_MAX_MESSAGE_LENGTH = 4095

let liveLocationTimer: NodeJS.Timeout | null = null

export const sleep = async (ms: number): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

export const huntKeyboard = (state: 'start' | 'end'): InlineKeyboardMarkup => ({
  inline_keyboard: [
    [
      state === 'start' ?
        { text: 'Start Community Hunt', callback_data: 'start_hunt' }
      : { text: 'End Community Hunt', callback_data: 'end_hunt' },
    ],
  ],
})

export const startLiveLocationTimer = (bikeNumber: number): void => {
  stopLiveLocationTimer()
  liveLocationTimer = setInterval(sendLiveLocation, 60 * 1000, bikeNumber)
}

export const stopLiveLocationTimer = (): void => {
  if (liveLocationTimer != null) {
    clearInterval(liveLocationTimer)
    liveLocationTimer = null
  }
}

const splitIntoMessages = (msg: string): string[] => {
  if (msg.length <= TELEGRAM_MAX_MESSAGE_LENGTH) return [msg]

  const isCodeBlock = msg.includes('```')
  const messages: string[] = []
  let message = ''

  for (const line of msg.split('\n').map((l) => `${l}\n`)) {
    const limit =
      isCodeBlock ?
        TELEGRAM_MAX_MESSAGE_LENGTH - 3
      : TELEGRAM_MAX_MESSAGE_LENGTH

    if (message.length + line.length > limit) {
      messages.push(isCodeBlock ? message + '```' : message)
      message = isCodeBlock ? '```markdown\n' + line : line
    } else {
      message += line
    }
  }
  messages.push(message)

  return messages
}

export const sendMessage = async (
  id: ChatId,
  msg: string,
  args: Omit<SendMessageParams, 'chat_id' | 'text'> = {},
): Promise<(Message | null)[]> => {
  const messages: string[] = splitIntoMessages(msg)

  try {
    let first: Message | null = null
    for (const message of messages) {
      const sent = await bot.api.sendMessage({
        chat_id: id,
        text: message,
        ...args,
      })
      first ??= sent
    }
    return [first]
  } catch (err) {
    logger.error({ err }, 'Error while sending message')
    return [null]
  }
}

export const sendLiveLocation = async (
  bikeNumber: number,
  start = false,
  args?: Record<string, unknown>,
): Promise<boolean> => {
  try {
    const bikes: BikeResponse[] = await fetchBikes()
    const bike: BikeResponse | undefined = bikes.find(
      (bike) => Number(bike.bikeNumber) === bikeNumber,
    )
    const currState: State = await stateHandler.getState()

    if (bike == undefined) return false

    const rawLocation = bike.tracker.rawLocation

    if (start) {
      const msg = await bot.api.sendLocation({
        chat_id: ADMIN_CHAT_ID,
        latitude: rawLocation?.lat ?? 0,
        longitude: rawLocation?.lng ?? 0,
        live_period: parseInt('0x7FFFFFFF', 16),
        ...args,
      })
      await stateHandler.startLiveLocation(
        String(bikeNumber),
        msg.message_id,
        rawLocation?.lat ?? 0,
        rawLocation?.lng ?? 0,
        DateTime.fromISO(rawLocation?.recordedAt ?? ''),
      )
      await bot.api.pinChatMessage({
        chat_id: ADMIN_CHAT_ID,
        message_id: msg.message_id,
        disable_notification: true,
      })
      return true
    }

    // A previous tracking run may still have calls in flight; those must not
    // write this bike's position into the message of another bike.
    if (currState.liveLocation?.bikeNumber !== String(bikeNumber)) return false

    if (
      rawLocation?.lat !== currState.liveLocation.lat ||
      rawLocation.lng !== currState.liveLocation.lng
    ) {
      await bot.api.editMessageLiveLocation({
        chat_id: ADMIN_CHAT_ID,
        message_id: currState.liveLocation.msgIDs.admin,
        latitude: rawLocation?.lat ?? 0,
        longitude: rawLocation?.lng ?? 0,
        // We need this, otherwise the markup gets lost on edit
        reply_markup: huntKeyboard(
          currState.liveLocation.msgIDs.community != null ? 'end' : 'start',
        ),
      })
      await stateHandler.updateLiveLocation(
        String(bikeNumber),
        rawLocation?.lat ?? 0,
        rawLocation?.lng ?? 0,
        DateTime.fromISO(rawLocation?.recordedAt ?? ''),
      )

      if (currState.liveLocation.msgIDs.community != null) {
        await bot.api.editMessageLiveLocation({
          chat_id: COMMUNITY_HUNT_CHAT_ID,
          message_id: currState.liveLocation.msgIDs.community,
          latitude: rawLocation?.lat ?? 0,
          longitude: rawLocation?.lng ?? 0,
        })
      }
    }
    return true
  } catch (err) {
    logger.error({ err, bikeNumber }, 'Error while updating live location')
    return false
  }
}

const deleteMessage = async (
  chatID: ChatId,
  msgID: number,
  context: string,
): Promise<void> => {
  try {
    await bot.api.deleteMessage({ chat_id: chatID, message_id: msgID })
  } catch (err) {
    logger.debug({ err, msgID }, `Failed to delete ${context}`)
  }
}

export const replyAndDelete = async (
  chatID: ChatId,
  text: string,
  msgIDToAck?: number,
  forwardOnSuccess = false,
): Promise<void> => {
  const sentMsgs = await sendMessage(chatID, text)
  const sentMsg = sentMsgs[0]

  await sleep(3000)

  if (msgIDToAck != null) {
    await deleteMessage(chatID, msgIDToAck, 'acknowledged message')
  }

  if (sentMsg != null) {
    await deleteMessage(chatID, sentMsg.message_id, 'sent message')

    if (forwardOnSuccess) {
      try {
        const chat = await bot.api.getChat({ chat_id: chatID })
        if (chat.type !== 'channel' && sentMsg.text) {
          await sendMessage(ADMIN_ANNOUNCEMENTS_CHANNEL_ID, sentMsg.text)
        }
      } catch (err) {
        logger.error({ err }, 'Failed to forward message')
      }
    }
  }
}

export const escapeMarkdownV2 = (text: string): string =>
  text.replaceAll(/[_*[\]()~`>#+\-=|{}.!\\]/g, '\\$&')
