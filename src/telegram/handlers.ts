import { DateTime } from 'luxon'
import { ChatId, Message } from 'node-telegram-bot-api'
import {
  getBikeOrUndefined,
  getUnlockCodeOrUndefined,
  setAvailability,
  setBikeAttributes,
  setUnlockCode,
} from '../api/eselApi.js'
import { logger } from '../api/logger.js'
import { bot } from '../commands.js'
import { ADMIN_CHAT_ID } from '../config.js'
import { replyAndDelete } from './helpers.js'

const getSenderName = async (chatID: ChatId, msg: Message): Promise<string> => {
  const chat = await bot.api.getChat({ chat_id: chatID })
  if (chat.type === 'channel') return msg.author_signature ?? ''
  return msg.from?.first_name ?? ''
}

const updateFailedText = (bikeNumber: string): string =>
  `There was an error while trying to update Bike ${bikeNumber}.`

export const handleAPIEvent = async (
  event: string,
  chatID: ChatId = ADMIN_CHAT_ID,
  msg: Message,
  args: string[],
): Promise<void> => {
  try {
    const bike = await getBikeOrUndefined(args[0])

    if (bike === undefined) {
      await replyAndDelete(
        chatID,
        `Bike with number ${args[0]} not found.`,
        msg.message_id,
      )
      return
    }
    const bikeNumber = bike.bikeNumber

    switch (event) {
      case 'changeLockCode': {
        const from = await getSenderName(chatID, msg)
        const changeResponse = await setUnlockCode(bikeNumber, from, args[1])

        if (!changeResponse) {
          await replyAndDelete(
            chatID,
            `There was an error while trying to update the unlock code for the lock of bike ${bikeNumber}.`,
            msg.message_id,
          )
          return
        }

        await replyAndDelete(
          chatID,
          `Unlock code for the lock of Bike ${bikeNumber} successfully updated by ${from}.`,
          msg.message_id,
          true,
        )
        logger.info(
          { bikeID: bikeNumber, from },
          'Lock code successfully changed',
        )
        break
      }
      case 'getLockCode': {
        const code = await getUnlockCodeOrUndefined(bikeNumber)
        if (code === undefined) return

        await replyAndDelete(
          chatID,
          `The code of bike ${bikeNumber} is ${code}.`,
          msg.message_id,
        )
        break
      }
      case 'enableBike':
      case 'disableBike': {
        const from = await getSenderName(chatID, msg)
        const action = event.split('Bike')[0]

        const response = await setAvailability(
          bikeNumber,
          from,
          event === 'enableBike',
        )

        if (!response) {
          await replyAndDelete(
            chatID,
            `There was an error while trying to ${action} bike ${bikeNumber}.`,
            msg.message_id,
          )
          return
        }

        await replyAndDelete(
          chatID,
          `Bike ${bikeNumber} successfully ${action}d by ${from}.`,
          msg.message_id,
          true,
        )
        logger.info(
          { bikeID: bikeNumber, from },
          `Bike successfully ${action}d`,
        )

        break
      }
      // case 'startRent': {
      //   ...
      // }
      // case 'finishRent': {
      //   ...
      // }
    }
  } catch (err) {
    logger.error({ err, event, chatID }, 'Unhandled error in handleAPIEvent')
  }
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

export const handleBikeEvent = async (
  event = 'inspection',
  chatID: ChatId = ADMIN_CHAT_ID,
  msg: Message,
  args: string[],
): Promise<void> => {
  try {
    let newValue = args[1] ?? ''

    if (event === 'inspection' || event === 'repair') {
      if (newValue === '') {
        newValue = DateTime.now().toFormat('dd.MM.yyyy')
      } else {
        const validFormat = EXPECTED_DATE_FORMATS.find(
          (f) => DateTime.fromFormat(newValue, f).isValid,
        )

        if (validFormat === undefined) {
          await replyAndDelete(
            chatID,
            `The provided Date ${newValue} is not in a valid Date format. Please conform to DD.MM.YYYY.`,
            msg.message_id,
          )
          return
        }
        newValue = DateTime.fromFormat(newValue, validFormat).toFormat(
          'dd.MM.yyyy',
        )
      }
    }

    const bike = await getBikeOrUndefined(args[0])

    if (bike === undefined) {
      await replyAndDelete(
        chatID,
        `Bike with number ${args[0]} not found.`,
        msg.message_id,
      )
      return
    }

    const from = await getSenderName(chatID, msg)

    if (event === 'inspection') {
      newValue = DateTime.fromFormat(newValue, 'dd.MM.yyyy').toFormat(
        'yyyy-LL-dd',
      )
      if (
        !(await setBikeAttributes(bike.bikeNumber, from, {
          last_inspection: newValue,
        }))
      ) {
        await replyAndDelete(
          chatID,
          updateFailedText(bike.bikeNumber),
          msg.message_id,
        )
      }
    }

    const formattedEvent = event.charAt(0).toUpperCase() + event.slice(1)
    const successMsg =
      event === 'inspection' || event === 'repair' ?
        `Last ${formattedEvent} for Bike ${bike.bikeNumber} successfully updated to ${newValue} by ${from}.`
      : `Option ${formattedEvent} for bike ${bike.bikeNumber} successfully updated to ${newValue} by ${from}.`

    await replyAndDelete(chatID, successMsg, msg.message_id, true)
    logger.info(
      { bikeID: bike.bikeNumber, event, from },
      'Bike attribute successfully updated',
    )
  } catch (err) {
    logger.error({ err, event, chatID }, 'Unhandled error in handleBikeEvent')
  }
}
