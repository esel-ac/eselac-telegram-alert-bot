import { DateTime, Settings } from 'luxon'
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
import { StateHandler } from '../state.js'
import { replyAndDelete } from './helpers.js'

Settings.defaultZone = 'Europe/Berlin'
Settings.defaultLocale = 'de-DE'

const stateHandler = new StateHandler()

const getSenderName = async (
  chatID: string | number,
  msg: Message,
): Promise<string> => {
  const chat = await bot.getChat(chatID)
  if (chat.type === 'channel') return msg.author_signature ?? ''
  return msg.from?.first_name ?? ''
}

export const handleAPIEvent = async (
  event: string,
  chatID: string = process.env.ADMIN_CHAT_ID ?? '',
  msg: Message,
): Promise<void> => {
  try {
    const match: string[] | undefined = msg.text?.split(' ')
    if (!match) return

    const bike = await getBikeOrUndefinedBeta(match[1])

    switch (event) {
      case 'changeLockCode': {
        if (bike === undefined) {
          await replyAndDelete(
            chatID,
            `Bike with number ${match[1]} not found.`,
            msg.message_id,
          )
          return
        }

        const lockResponse = await fetchLock(
          process.env.ENDPOINT ?? '',
          process.env.ESEL_TOKEN ?? '',
          bike.bikeNumber,
        )
        if (!lockResponse.success || lockResponse.data == null) {
          await replyAndDelete(
            chatID,
            `There was an error while trying to fetch the lock of bike ${bike.bikeNumber}.`,
            msg.message_id,
          )
          return
        }

        const changeResponse = await changeLockCode(
          process.env.ENDPOINT ?? '',
          process.env.ESEL_TOKEN ?? '',
          match[2],
          lockResponse.data.lock.pk,
        )
        if (changeResponse.success) {
          const from = await getSenderName(chatID, msg)
          await replyAndDelete(
            chatID,
            `Unlock code for the lock of Bike ${bike.bikeNumber} successfully updated by ${from}.`,
            msg.message_id,
            true,
          )
          logger.info(
            { bikeID: bike.bikeNumber, from },
            'Lock code successfully changed',
          )
        } else {
          await replyAndDelete(
            chatID,
            `There was an error while trying to update the unlock code for the lock of bike ${bike.bikeNumber}.`,
            msg.message_id,
          )
        }
        break
      }
      case 'getLockCode': {
        if (bike === undefined) {
          await replyAndDelete(
            chatID,
            `Bike with number ${match[1]} not found.`,
            msg.message_id,
          )
          return
        }

        const lockResponse = await fetchLock(
          process.env.ENDPOINT ?? '',
          process.env.ESEL_TOKEN ?? '',
          bike.bikeNumber,
        )
        if (lockResponse.success && lockResponse.data != null) {
          await replyAndDelete(
            chatID,
            `The code of bike ${bike.bikeNumber} is ${lockResponse.data.lock.unlock_key}.`,
            msg.message_id,
          )
        } else {
          await replyAndDelete(
            chatID,
            `There was an error while trying to fetch the lock of bike ${bike.bikeNumber}.`,
            msg.message_id,
          )
        }
        break
      }
      case 'startRent': {
        if (bike === undefined) {
          await replyAndDelete(
            chatID,
            `Bike with number ${match[1]} not found.`,
            msg.message_id,
          )
          return
        }
        if (await stateHandler.rentExists(bike.bikeNumber)) {
          await replyAndDelete(
            chatID,
            `There already exists a rent for bike ${bike.bikeNumber}.`,
            msg.message_id,
          )
          return
        }

        const startRentResponse = await startRent(
          process.env.ENDPOINT ?? '',
          process.env.ESEL_TOKEN ?? '',
          bike.bikeNumber,
        )
        if (startRentResponse != null) {
          await stateHandler.addRent(
            bike.bikeNumber,
            startRentResponse.finish_url,
          )
          const from = await getSenderName(chatID, msg)
          await replyAndDelete(
            chatID,
            `A rent has been started for bike ${bike.bikeNumber} by ${from}.`,
            msg.message_id,
            true,
          )

          const unlockResponse = await unlock(
            startRentResponse.unlock_url,
            process.env.ESEL_TOKEN ?? '',
          )
          if (unlockResponse != null) {
            await replyAndDelete(
              chatID,
              `The code of bike ${bike.bikeNumber} is ${unlockResponse.data.unlock_key}.`,
            )
          } else {
            await replyAndDelete(
              chatID,
              `There was an error while trying to unlock bike ${bike.bikeNumber}.`,
            )
          }
          logger.info(
            { bikeID: bike.bikeNumber, from },
            'Rent successfully started',
          )
        } else {
          await replyAndDelete(
            chatID,
            `There was an error while trying to rent bike ${bike.bikeNumber}.`,
            msg.message_id,
          )
        }
        break
      }
      case 'finishRent': {
        if (bike === undefined) {
          await replyAndDelete(
            chatID,
            `Bike with number ${match[1]} not found.`,
            msg.message_id,
          )
          return
        }
        if (!(await stateHandler.rentExists(bike.bikeNumber))) {
          await replyAndDelete(
            chatID,
            `There is no running rent for bike ${bike.bikeNumber}.`,
            msg.message_id,
          )
          return
        }

        const finishRentResponse = await finishRent(
          await stateHandler.getRentFinishUrl(bike.bikeNumber),
          process.env.ESEL_TOKEN ?? '',
        )
        if (finishRentResponse != null) {
          await stateHandler.removeRent(bike.bikeNumber)
          await replyAndDelete(
            chatID,
            `Rent for bike ${bike.bikeNumber} successfully finished.`,
            msg.message_id,
          )
          logger.info({ bikeID: bike.bikeNumber }, 'Rent successfully finished')
        } else {
          await replyAndDelete(
            chatID,
            `There was an error while trying to finish the rent for bike ${bike.bikeNumber}.`,
            msg.message_id,
          )
        }
        break
      }
    }
  } catch (err) {
    logger.error({ err, event, chatID }, 'Unhandled error in handleAPIEvent')
  }
}

export const handleBikeEvent = async (
  event = 'inspection',
  chatID: ChatId = process.env.ADMIN_CHAT_ID ?? '',
  msg: Message,
): Promise<void> => {
  try {
    const match: string[] | undefined = msg.text?.split(' ')
    if (!match) return

    let newValue = match.slice(2).find((m) => m !== '') ?? ''

    if (event === 'inspection' || event === 'repair') {
      if (newValue !== '') {
        const expectedDateFormats = [
          'dd.MM.yyyy',
          'dd.MM.yy',
          'd.M.yy',
          'd.M.yyyy',
          'dd.M.yy',
          'dd.M.yyyy',
          'd.MM.yy',
          'd.MM.yyyy',
        ]
        const validFormat = expectedDateFormats.find(
          (f) => DateTime.fromFormat(newValue, f).isValid,
        )

        if (!validFormat) {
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
      } else {
        newValue = DateTime.now().toFormat('dd.MM.yyyy')
      }
    }

    const bike = await getBikeOrUndefined(match[1])

    if (bike === undefined) {
      await replyAndDelete(
        chatID,
        `Bike with number ${match[1]} not found.`,
        msg.message_id,
      )
      return
    } else if (!bike.wiki_link) {
      await replyAndDelete(
        chatID,
        `Bike with number ${match[1]} has no wiki link provided in the Backend.`,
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
          `There was an error while trying to update Bike ${bike.bike_number}.`,
          msg.message_id,
        )
      }
    }
    const baseurl: string = bike.wiki_link.split('//')[1].split('/')[0]
    const bikeDocs = await fetchWikiDocumentList(
      baseurl,
      process.env.WIKI_TOKEN ?? '',
    )
    const relevantBikeDoc = bikeDocs.data?.find((b) =>
      b.title.includes(bike.bike_number),
    )

    if (relevantBikeDoc !== undefined) {
      const replaceText: string = setOption(
        event,
        relevantBikeDoc.text,
        newValue,
      )
      const response = await updateWikiDocument(
        baseurl,
        process.env.WIKI_TOKEN ?? '',
        relevantBikeDoc.id,
        replaceText,
      )

      if (response.data != null) {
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
      } else {
        await replyAndDelete(
          chatID,
          `There was an error while trying to update Bike ${bike.bike_number}.`,
          msg.message_id,
        )
      }
    }
  } catch (err) {
    logger.error({ err, event, chatID }, 'Unhandled error in handleBikeEvent')
  }
}
