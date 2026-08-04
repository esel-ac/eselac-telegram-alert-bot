import { DateTime, Settings } from 'luxon'
import {
  ChatId,
  InlineKeyboardMarkup,
  Message,
  SendMessageParams,
} from 'node-telegram-bot-api'
import { logger } from '../api/logger.js'
import { BikeResponseBeta, fetchBikesBeta } from '../beta.js'
import { bot } from '../commands.js'
import { stateHandler } from '../state.js'
import { State } from '../types.js'

Settings.defaultZone = 'Europe/Berlin'
Settings.defaultLocale = 'de-DE'

let liveLocationTimer: NodeJS.Timeout | null = null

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

export const sendMessage = async (
  id: ChatId,
  msg: string,
  args: Omit<SendMessageParams, 'chat_id' | 'text'> = {},
): Promise<(Message | null)[]> => {
  const splitMessage: string[] = msg.split('\n').map((l) => `${l}\n`)
  const messages: string[] = []

  if (msg.length > 4095) {
    let message = ''
    for (const line of splitMessage) {
      if (msg.includes('```')) {
        if (message.length + 3 + line.length > 4095) {
          messages.push(message + '```')
          message = '```markdown\n' + line
        } else {
          message += line
        }
      } else {
        if (message.length + line.length > 4095) {
          messages.push(message)
          message = line
        } else {
          message += line
        }
      }
    }
    messages.push(message)
  } else {
    messages.push(msg)
  }

  try {
    let first: Message | null = null
    for (const message of messages) {
      if (messages.indexOf(message) === 0) {
        first = await bot.sendMessage(id, message, args)
      } else {
        await bot.sendMessage(id, message, args)
      }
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
    const bikes: BikeResponseBeta[] = await fetchBikesBeta(
      process.env.BETA_ENDPOINT ?? '',
      process.env.BETA_ENDPOINT_WEBHOOK_SECRET ?? '',
    )
    const bike: BikeResponseBeta | undefined = bikes.find(
      (bike) => Number(bike.bikeNumber) === bikeNumber,
    )
    const currState: State = await stateHandler.getState()

    if (bike == undefined) return false

    const rawLocation = bike.tracker.rawLocation

    // We need this, otherwise the markup gets lost on edit
    const liveLocationReplyMarkup: InlineKeyboardMarkup =
      currState.liveLocation?.msgIDs.community != null ?
        {
          inline_keyboard: [
            [
              {
                text: 'End Community Hunt',
                callback_data: 'end_hunt',
              },
            ],
          ],
        }
      : {
          inline_keyboard: [
            [
              {
                text: 'Start Community Hunt',
                callback_data: 'start_hunt',
              },
            ],
          ],
        }

    if (start) {
      const msg = await bot.sendLocation(
        process.env.ADMIN_CHAT_ID ?? 0,
        rawLocation?.lat ?? 0,
        rawLocation?.lng ?? 0,
        { live_period: parseInt('0x7FFFFFFF', 16), ...args },
      )
      await stateHandler.startLiveLocation(
        String(bikeNumber),
        msg.message_id,
        rawLocation?.lat ?? 0,
        rawLocation?.lng ?? 0,
        DateTime.fromISO(rawLocation?.recordedAt ?? ''),
      )
      await bot.pinChatMessage(process.env.ADMIN_CHAT_ID ?? 0, msg.message_id, {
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
      await bot.editMessageLiveLocation(
        rawLocation?.lat ?? 0,
        rawLocation?.lng ?? 0,
        {
          chat_id: process.env.ADMIN_CHAT_ID,
          message_id: currState.liveLocation.msgIDs.admin,
          reply_markup: liveLocationReplyMarkup,
        },
      )
      await stateHandler.updateLiveLocation(
        String(bikeNumber),
        rawLocation?.lat ?? 0,
        rawLocation?.lng ?? 0,
        DateTime.fromISO(rawLocation?.recordedAt ?? ''),
      )

      if (currState.liveLocation.msgIDs.community != null) {
        await bot.editMessageLiveLocation(
          rawLocation?.lat ?? 0,
          rawLocation?.lng ?? 0,
          {
            chat_id: process.env.COMMUNITY_HUNT_CHAT_ID,
            message_id: currState.liveLocation.msgIDs.community,
          },
        )
      }
    }
    return true
  } catch (err) {
    logger.error({ err, bikeNumber }, 'Error while updating live location')
    return false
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

  await new Promise((resolve) => setTimeout(resolve, 3000))

  if (msgIDToAck != null) {
    try {
      await bot.deleteMessage(chatID, msgIDToAck)
    } catch (err) {
      logger.debug({ err, msgIDToAck }, 'Failed to delete acknowledged message')
    }
  }

  if (sentMsg != null) {
    try {
      await bot.deleteMessage(chatID, sentMsg.message_id)
    } catch (err) {
      logger.debug(
        { err, msgID: sentMsg.message_id },
        'Failed to delete sent message',
      )
    }

    if (forwardOnSuccess) {
      try {
        const chat = await bot.getChat(chatID)
        if (chat.type !== 'channel' && sentMsg.text) {
          await sendMessage(
            process.env.ADMIN_ANNOUNCEMENTS_CHANNEL_ID ?? '',
            sentMsg.text,
          )
        }
      } catch (err) {
        logger.error({ err }, 'Failed to forward message')
      }
    }
  }
}
