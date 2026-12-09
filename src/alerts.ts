import { CronJob } from 'cron'
import { DateTime } from 'luxon'
import { InputFile } from 'node-telegram-bot-api'
import { setTimeout as sleep } from 'timers/promises'
import { fetchBikes, getMapImageOrUndefined } from './api/eselApi.js'
import {
  ADMIN_ANNOUNCEMENTS_CHANNEL_ID,
  ADMIN_CHAT_ID,
  BASE_URL,
  BIKE_INSPECTION_THRESHOLD_DAYS,
  INSPECTION_ALERT_ENABLED,
  POLLING_INTERVAL_MS,
} from './config.js'
import { logger } from './logger.js'
import { stateHandler } from './state.js'
import { bot } from './telegram/bot.js'
import { sendMessage } from './telegram/messages.js'

const checkInspections = async (): Promise<void> => {
  logger.info('Commencing bikes check…')
  try {
    const overdue = (await fetchBikes())
      .flatMap((bike) => {
        if (!bike.available || !bike.lastInspection) return []

        const days = Math.floor(
          DateTime.now().diff(
            DateTime.fromFormat(bike.lastInspection, 'yyyy-LL-dd'),
            'days',
          ).days,
        )

        return days >= BIKE_INSPECTION_THRESHOLD_DAYS ?
            [{ bikeNumber: bike.bikeNumber, days }]
          : []
      })
      .sort((a, b) => b.days - a.days)

    if (overdue.length > 0) {
      const bikeNumbers = overdue.map(({ bikeNumber }) => bikeNumber)
      const text =
        `Die folgenden Esel wurden schon seit *${BIKE_INSPECTION_THRESHOLD_DAYS}* Tagen nicht mehr inspiziert: (${overdue.length})\n` +
        overdue
          .map(
            ({ bikeNumber, days }) =>
              `- *${bikeNumber}:* Letzte Inspektion vor ${days} Tagen\n`,
          )
          .join('') +
        `[Zur Karte](${BASE_URL}/admin/map?bikeNumber=${bikeNumbers.join(',')})`

      const map = await getMapImageOrUndefined(bikeNumbers)

      if (map === undefined) {
        await sendMessage(ADMIN_ANNOUNCEMENTS_CHANNEL_ID, text, {
          parse_mode: 'Markdown',
        })
      } else {
        await bot.api.sendPhoto({
          chat_id: ADMIN_ANNOUNCEMENTS_CHANNEL_ID,
          photo: new InputFile(map),
          caption: text,
          parse_mode: 'Markdown',
          show_caption_above_media: true,
        })
      }
    }
  } catch (err) {
    logger.error({ err }, 'Error during bikes check')
  }
  logger.info('Bikes check completed')
}

const checkSubscriptions = async (): Promise<void> => {
  try {
    const { subscriptions } = await stateHandler.getState()
    if (subscriptions.length === 0) return

    const bikes = await fetchBikes()

    for (const subscription of subscriptions) {
      const location = bikes.find(
        (bike) => Number(bike.bikeNumber) === subscription.id,
      )?.tracker.rawLocation

      if (
        location == null ||
        (location.lat === subscription.lat && location.lng === subscription.lng)
      ) {
        continue
      }

      await stateHandler.updateSubscription(
        subscription.id,
        location.lat,
        location.lng,
      )
      await sendMessage(
        ADMIN_CHAT_ID,
        `Neue Position von Bike ${subscription.id}:\n(${DateTime.fromISO(location.recordedAt).toFormat('HH:mm:ss – dd.MM.yy (ZZZZ)')})`,
      )
      await bot.api.sendLocation({
        chat_id: ADMIN_CHAT_ID,
        latitude: location.lat,
        longitude: location.lng,
      })
      await sleep(2000)
    }
  } catch (err) {
    logger.error({ err }, 'Error during subscriptions check')
  }
}

export const scheduleAlerts = async (): Promise<void> => {
  if (INSPECTION_ALERT_ENABLED) {
    CronJob.from({
      cronTime: '0 12 * * *',
      onTick: checkInspections,
      start: true,
      timeZone: 'Europe/Berlin',
    })
  }

  await checkSubscriptions()
  setInterval(checkSubscriptions, POLLING_INTERVAL_MS)
}
