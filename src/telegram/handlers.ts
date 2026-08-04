import { DateTime } from 'luxon'
import { ChatId, Message } from 'node-telegram-bot-api'
import {
  changeLockCode,
  fetchLock,
  finishRent,
  getBikeOrUndefined,
  startRent,
  unlock,
} from '../api/eselApi.js'
import { logger } from '../api/logger.js'
import {
  fetchWikiDocumentList,
  setOption,
  updateWikiDocument,
} from '../api/wikiApi.js'
import { getBikeOrUndefinedBeta, setBikeAttributesBeta } from '../beta.js'
import { bot } from '../commands.js'
import { ADMIN_CHAT_ID } from '../config.js'
import { stateHandler } from '../state.js'
import { LockResponse } from '../types.js'
import { replyAndDelete } from './helpers.js'

const getSenderName = async (chatID: ChatId, msg: Message): Promise<string> => {
  const chat = await bot.getChat(chatID)
  if (chat.type === 'channel') return msg.author_signature ?? ''
  return msg.from?.first_name ?? ''
}

const updateFailedText = (bikeNumber: string): string =>
  `There was an error while trying to update Bike ${bikeNumber}.`

// Resolves the lock and reports failure to the chat, so callers only deal with the success case.
const getLockOrUndefined = async (
  chatID: ChatId,
  msg: Message,
  bikeNumber: string,
): Promise<LockResponse | undefined> => {
  const lockResponse = await fetchLock(bikeNumber)

  if (!lockResponse.success || lockResponse.data == null) {
    await replyAndDelete(
      chatID,
      `There was an error while trying to fetch the lock of bike ${bikeNumber}.`,
      msg.message_id,
    )
    return undefined
  }

  return lockResponse.data.lock
}

export const handleAPIEvent = async (
  event: string,
  chatID: ChatId = ADMIN_CHAT_ID,
  msg: Message,
  args: string[],
): Promise<void> => {
  try {
    const bike = await getBikeOrUndefinedBeta(args[0])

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
        const lock = await getLockOrUndefined(chatID, msg, bikeNumber)
        if (lock === undefined) return

        const changeResponse = await changeLockCode(args[1], lock.pk)
        if (!changeResponse.success) {
          await replyAndDelete(
            chatID,
            `There was an error while trying to update the unlock code for the lock of bike ${bikeNumber}.`,
            msg.message_id,
          )
          return
        }

        const from = await getSenderName(chatID, msg)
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
        const lock = await getLockOrUndefined(chatID, msg, bikeNumber)
        if (lock === undefined) return

        await replyAndDelete(
          chatID,
          `The code of bike ${bikeNumber} is ${lock.unlock_key}.`,
          msg.message_id,
        )
        break
      }
      case 'startRent': {
        if (await stateHandler.rentExists(bikeNumber)) {
          await replyAndDelete(
            chatID,
            `There already exists a rent for bike ${bikeNumber}.`,
            msg.message_id,
          )
          return
        }

        const startRentResponse = await startRent(bikeNumber)
        if (startRentResponse == null) {
          await replyAndDelete(
            chatID,
            `There was an error while trying to rent bike ${bikeNumber}.`,
            msg.message_id,
          )
          return
        }

        await stateHandler.addRent(bikeNumber, startRentResponse.finish_url)
        const from = await getSenderName(chatID, msg)
        await replyAndDelete(
          chatID,
          `A rent has been started for bike ${bikeNumber} by ${from}.`,
          msg.message_id,
          true,
        )

        const unlockResponse = await unlock(startRentResponse.unlock_url)
        await replyAndDelete(
          chatID,
          unlockResponse != null ?
            `The code of bike ${bikeNumber} is ${unlockResponse.data.unlock_key}.`
          : `There was an error while trying to unlock bike ${bikeNumber}.`,
        )
        logger.info({ bikeID: bikeNumber, from }, 'Rent successfully started')
        break
      }
      case 'finishRent': {
        if (!(await stateHandler.rentExists(bikeNumber))) {
          await replyAndDelete(
            chatID,
            `There is no running rent for bike ${bikeNumber}.`,
            msg.message_id,
          )
          return
        }

        const finishRentResponse = await finishRent(
          await stateHandler.getRentFinishUrl(bikeNumber),
        )
        if (finishRentResponse == null) {
          await replyAndDelete(
            chatID,
            `There was an error while trying to finish the rent for bike ${bikeNumber}.`,
            msg.message_id,
          )
          return
        }

        await stateHandler.removeRent(bikeNumber)
        await replyAndDelete(
          chatID,
          `Rent for bike ${bikeNumber} successfully finished.`,
          msg.message_id,
        )
        logger.info({ bikeID: bikeNumber }, 'Rent successfully finished')
        break
      }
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
    } else if (!bike.wiki_link) {
      await replyAndDelete(
        chatID,
        `Bike with number ${args[0]} has no wiki link provided in the Backend.`,
        msg.message_id,
      )
      return
    }

    if (event === 'inspection') {
      const newBetaValue = DateTime.fromFormat(newValue, 'dd.MM.yyyy').toFormat(
        'yyyy-LL-dd',
      )
      if (
        !(await setBikeAttributesBeta(
          bike.bike_number,
          msg.from?.username ?? msg.from?.first_name ?? '',
          { last_inspection: newBetaValue },
        ))
      ) {
        await replyAndDelete(
          chatID,
          updateFailedText(bike.bike_number),
          msg.message_id,
        )
      }
    }

    const baseurl: string = bike.wiki_link.split('//')[1].split('/')[0]
    const bikeDocs = await fetchWikiDocumentList(baseurl)
    const relevantBikeDoc = bikeDocs.data?.find((b) =>
      b.title.includes(bike.bike_number),
    )

    if (relevantBikeDoc === undefined) return

    const response = await updateWikiDocument(
      baseurl,
      relevantBikeDoc.id,
      setOption(event, relevantBikeDoc.text, newValue),
    )

    if (response.data == null) {
      await replyAndDelete(
        chatID,
        updateFailedText(bike.bike_number),
        msg.message_id,
      )
      return
    }

    const from = await getSenderName(chatID, msg)
    const formattedEvent = event.charAt(0).toUpperCase() + event.slice(1)
    const successMsg =
      event === 'inspection' || event === 'repair' ?
        `Last ${formattedEvent} for Bike ${bike.bike_number} successfully updated to ${newValue} by ${from}.`
      : `Option ${formattedEvent} for bike ${bike.bike_number} successfully updated to ${newValue} by ${from}.`

    await replyAndDelete(chatID, successMsg, msg.message_id, true)
    logger.info(
      { bikeID: bike.bike_number, event, from },
      'Wiki option successfully updated',
    )
  } catch (err) {
    logger.error({ err, event, chatID }, 'Unhandled error in handleBikeEvent')
  }
}
