import { CronJob } from 'cron'
import { DateTime } from 'luxon'
import { InputFile } from 'node-telegram-bot-api'
import { run } from 'node-telegram-bot-api/node'
import { fetchBikes, getMapImage } from './api/eselApi.js'
import { logger } from './api/logger.js'
import { bot } from './commands.js'
import {
  ADMIN_ANNOUNCEMENTS_CHANNEL_ID,
  ADMIN_CHAT_ID,
  BASE_URL,
  BIKE_INSPECTION_THRESHOLD_DAYS,
  INSPECTION_ALERT_ENABLED,
  POLLING_INTERVAL_MS,
} from './config.js'
import { stateHandler } from './state.js'
import {
  sendLiveLocation,
  sendMessage,
  sleep,
  startLiveLocationTimer,
} from './telegram/helpers.js'
import { BikeResponse, BikeSubscription, State } from './types.js'

const sendLocationMessage = async (
  chatID: string,
  lat: number,
  lng: number,
): Promise<void> => {
  await bot.api.sendLocation({ chat_id: chatID, latitude: lat, longitude: lng })
  await sleep(2000)
}

const doBikesCheck = async () => {
  logger.info('Commencing bikes check…')
  try {
    const bikeInspections: { bike: string; time: number }[] = []

    const bikes: BikeResponse[] = (await fetchBikes()).filter(
      (bike) => bike.available && bike.lastInspection != null,
    )

    for (const bike of bikes) {
      if (!bike.lastInspection) continue

      const lastInspectionDate = DateTime.fromFormat(
        bike.lastInspection,
        'yyyy-LL-dd',
      )

      const lastInspectionTimeDiff: number = Math.floor(
        DateTime.now().diff(lastInspectionDate, 'days').days,
      )

      if (lastInspectionTimeDiff >= BIKE_INSPECTION_THRESHOLD_DAYS) {
        bikeInspections.push({
          bike: bike.bikeNumber,
          time: lastInspectionTimeDiff,
        })
      }
    }

    if (bikeInspections.length > 0) {
      const msg =
        'Die folgenden Esel wurden schon seit *' +
        BIKE_INSPECTION_THRESHOLD_DAYS +
        `* Tagen nicht mehr inspiziert: (${bikeInspections.length})\n` +
        bikeInspections
          .sort((a, b) => b.time - a.time)
          .map(
            (inspection) =>
              `- *${inspection.bike}:* Letzte Inspektion vor ${inspection.time} Tagen\n`,
          )
          .join('') +
        `[Zur Karte](${BASE_URL}/admin/map?bikeNumber=${bikeInspections.map((inspection) => inspection.bike).join(',')})`

      const mapImage = await getMapImage(
        bikeInspections.map((inspection) => inspection.bike),
      )

      await bot.api.sendPhoto({
        chat_id: ADMIN_ANNOUNCEMENTS_CHANNEL_ID,
        photo: mapImage === null ? '' : new InputFile(mapImage),
        caption: msg,
        parse_mode: 'Markdown',
        show_caption_above_media: true,
      })
    }
  } catch (err) {
    logger.error({ err }, 'Error during doBikesCheck loop')
  }
  logger.info('Bikes check completed')
}

const doSubscriptionsCheck = async (): Promise<void> => {
  try {
    const currState: State = await stateHandler.getState()

    if (currState.subscriptions.length === 0) return

    const bikes: BikeResponse[] = await fetchBikes()

    const bikeSubscriptions: BikeSubscription[] = currState.subscriptions

    for (const subscription of bikeSubscriptions) {
      const bike: BikeResponse | undefined = bikes.find(
        (bike) => Number(bike.bikeNumber) === subscription.id,
      )

      if (
        bike?.tracker.rawLocation != undefined &&
        subscription.lat !== bike.tracker.rawLocation.lat &&
        subscription.lng !== bike.tracker.rawLocation.lng
      ) {
        await stateHandler.updateSubscription(
          subscription.id,
          bike.tracker.rawLocation.lat,
          bike.tracker.rawLocation.lng,
        )

        await sendMessage(
          ADMIN_CHAT_ID,
          `Neue Position von Bike ${subscription.id}:\n(${DateTime.fromISO(bike.tracker.rawLocation.recordedAt).toFormat('HH:mm:ss – dd.MM.yy (ZZZZ)')})`,
        )
        await sendLocationMessage(
          ADMIN_CHAT_ID,
          bike.tracker.rawLocation.lat,
          bike.tracker.rawLocation.lng,
        )
      }
    }
  } catch (err) {
    logger.error({ err }, 'Error during doSubscriptionsCheck loop')
  }
}

const activeLiveLocation = await stateHandler.getLiveLocation()
if (activeLiveLocation !== null) {
  const bikeNumber = Number(activeLiveLocation.bikeNumber)

  startLiveLocationTimer(bikeNumber)
  await sendLiveLocation(bikeNumber)
}

if (INSPECTION_ALERT_ENABLED) {
  new CronJob(
    '0 12 * * *',
    doBikesCheck,
    null,
    true,
    'Europe/Berlin',
    null,
    false,
  )
}

const pollingTasks = [doSubscriptionsCheck]

try {
  for (const task of pollingTasks) {
    await task()
  }
} catch (err) {
  logger.fatal({ err }, 'Failed to complete initial startup checks')
}

for (const task of pollingTasks) {
  setInterval(task, POLLING_INTERVAL_MS)
}

logger.info('Bot successfully started!')

try {
  await run(bot, {
    onError: (err) => {
      logger.error({ err }, 'Telegram bot polling error')
    },
  })
} catch (err) {
  logger.fatal({ err }, 'Telegram bot polling stopped')
  process.exit(1)
}

// run() resolves on SIGINT/SIGTERM, but the timers would keep the process alive.
process.exit(0)
