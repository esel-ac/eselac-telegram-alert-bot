import { CronJob } from 'cron'
import { DateTime } from 'luxon'
import Parser from 'rss-parser'
import { fetchBikes } from './api/eselApi.js'
import { logger } from './api/logger.js'
import { fetchWikiDocument, getOption } from './api/wikiApi.js'
import { BikeResponseBeta, fetchBikesBeta } from './beta.js'
import { bot, coalesceTracker } from './commands.js'
import {
  ADMIN_ANNOUNCEMENTS_CHANNEL_ID,
  ADMIN_CHAT_ID,
  BETA_ENDPOINT,
  BIKE_INSPECTION_THRESHOLD_DAYS,
  ENDPOINT,
  ESEL_TOKEN,
  INSPECTION_ALERT_ENABLED,
  POLLING_INTERVAL_MS,
  TRACKER_OFFLINE_THRESHOLD_MINUTES,
  USERS_TO_MENTION,
} from './config.js'
import { stateHandler } from './state.js'
import {
  sendLiveLocation,
  sendMessage,
  sleep,
  startLiveLocationTimer,
} from './telegram/helpers.js'
import { BikeResponse, BikeSubscription, State } from './types.js'

let mentionCooldown: DateTime = DateTime.now()
let deadTrackerCooldown: DateTime = DateTime.now()
let lastUpdate: DateTime = DateTime.now()

const parser: Parser = new Parser({
  headers: {
    Authorization: 'Token ' + ESEL_TOKEN,
    Accept: 'application/json',
  },
})

const sendLocationMessage = async (
  chatID: string,
  lat: number,
  lng: number,
): Promise<void> => {
  await bot.sendLocation(chatID, lat, lng)
  await sleep(2000)
}

const doUpdate = async () => {
  try {
    const feed: Record<string, unknown> &
      Parser.Output<Record<string, unknown>> = await parser.parseURL(
      ENDPOINT + 'maintenance/logentryfeed?format=json',
    )
    const thresholdGeofenceItems: (Record<string, unknown> & Parser.Item)[] =
      feed.items.filter((item) => {
        const content = item.content ?? ''
        return (
          (content.includes('moved above threshold without Rent') ||
            content.includes('geofence')) &&
          DateTime.fromISO(item.isoDate ?? '') > lastUpdate
        )
      })
    const autoFinishRentItems: (Record<string, unknown> & Parser.Item)[] =
      feed.items.filter((item) =>
        (item.content ?? '').includes('has been auto finished'),
      )

    if (thresholdGeofenceItems.length > 0) {
      // Obtain a copy of all bike locations, we're gonna need it later
      const bikes: BikeResponseBeta[] = await fetchBikesBeta()
      const currentState: State = await stateHandler.getState()

      for (const content of thresholdGeofenceItems.map(
        (item) => item.content,
      )) {
        const bikeID: string | undefined = (content?.match(/\d{4}/g) ?? [])[0]
        if (
          content != undefined &&
          bikeID != undefined &&
          !(
            (content.includes('moved above threshold without Rent') ||
              content.includes('geofence')) &&
            (currentState.liveLocation?.bikeNumber === bikeID ||
              currentState.subscriptions
                .map((subscription) => subscription.id)
                .includes(Number(bikeID)) ||
              currentState.mutedBikes.includes(bikeID))
          )
        ) {
          await sendMessage(
            ADMIN_CHAT_ID,
            content +
              `\n${BETA_ENDPOINT}/admin/locations?filter=bikeNumber:${bikeID}`,
            { parse_mode: 'HTML' },
          )

          // Look up the location of the bike and send a telegram location along with the message
          const location: [number, number] = bikes
            .filter((bike) => bike.bikeNumber === bikeID)
            .map((bike) => [
              bike.tracker.rawLocation?.lat,
              bike.tracker.rawLocation?.lng,
            ])[0] as [number, number]

          await sendLocationMessage(ADMIN_CHAT_ID, ...location)
        }
      }
    }

    if (autoFinishRentItems.length > 0) {
      for (const content of autoFinishRentItems.map((item) => item.content)) {
        if (content !== undefined) {
          const bikeID: string | undefined = (content.match(/\d{4}/g) ?? [])[0]

          if (bikeID !== undefined && (await stateHandler.rentExists(bikeID))) {
            await stateHandler.removeRent(bikeID)
          }
        }
      }
    }

    lastUpdate = thresholdGeofenceItems
      .map((item) => DateTime.fromISO(item.isoDate ?? ''))
      .reduce((latest, current) => {
        return latest < current ? current : latest
      }, lastUpdate)
  } catch (err) {
    logger.error({ err }, 'Error during doUpdate loop')
  }
}

const doBikesCheck = async () => {
  logger.info('Commencing bikes check…')
  try {
    const bikeInspections: { bike: string; time: number }[] = []

    const bikes: BikeResponse[] = (await fetchBikes()).filter(
      (bike) =>
        bike.wiki_link != null &&
        bike.wiki_link !== '' &&
        bike.availability_status === 'available',
    )

    for (const bike of bikes) {
      if (bike.wiki_link != null) {
        const baseurl: string = bike.wiki_link.split('//')[1].split('/')[0]
        let date: DateTime = DateTime.now()

        const document = await fetchWikiDocument(
          baseurl,
          bike.wiki_link.split('/')[bike.wiki_link.split('/').length - 1],
        )

        if (document.data != null) {
          const inspection: string[] = getOption(
            'inspection',
            document.data.text,
          ).split('.')

          const day: number = parseInt(inspection[0])
          const month: number = parseInt(inspection[1])
          const year: number =
            inspection[2].length === 2 ?
              parseInt(inspection[2]) + 2000
            : parseInt(inspection[2])

          date = DateTime.local(year, month, day)
        }

        const lastInspectionTimeDiff: number = Math.floor(
          DateTime.now().diff(date, 'days').days,
        )

        if (lastInspectionTimeDiff >= BIKE_INSPECTION_THRESHOLD_DAYS) {
          bikeInspections.push({
            bike: bike.bike_number,
            time: lastInspectionTimeDiff,
          })
        }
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
          .join('')

      await sendMessage(ADMIN_ANNOUNCEMENTS_CHANNEL_ID, msg, {
        parse_mode: 'Markdown',
      })

      for (const inspection of bikeInspections) {
        const bike = bikes.find((bike) => bike.bike_number === inspection.bike)

        const chosenTracker = coalesceTracker(bike)

        if (bike != undefined && chosenTracker != undefined) {
          await sendLocationMessage(
            ADMIN_ANNOUNCEMENTS_CHANNEL_ID,
            chosenTracker.lat,
            chosenTracker.lng,
          )
        }
      }
    }
  } catch (err) {
    logger.error({ err }, 'Error during doBikesCheck loop')
  }
  logger.info('Bikes check completed')
}

const doAllTrackerOfflineCheck = async (): Promise<void> => {
  try {
    if (DateTime.now().diff(mentionCooldown, 'hours').hours >= 2) {
      const bikes: BikeResponseBeta[] = await fetchBikesBeta()

      if (
        bikes
          .filter(
            (bike) => bike.tracker.rawLocation != undefined && bike.available,
          )
          .every(
            (bike) =>
              DateTime.now().diff(
                DateTime.fromISO(bike.tracker.rawLocation?.recordedAt ?? ''),
                'minutes',
              ).minutes > TRACKER_OFFLINE_THRESHOLD_MINUTES,
          )
      ) {
        const users: string = USERS_TO_MENTION.split(',')
          .map((user) => '@' + user.trim())
          .join(' ')

        await sendMessage(ADMIN_CHAT_ID, users + ' Tracker down!')
        mentionCooldown = DateTime.now()
      }
    }
  } catch (err) {
    logger.error({ err }, 'Error during doAllTrackerOfflineCheck loop')
  }
}

const doTrackerDeadAndSubscriptionsCheck = async (): Promise<void> => {
  try {
    const currState: State = await stateHandler.getState()
    const checkDeadTrackers =
      DateTime.now().diff(deadTrackerCooldown, 'hours').hours >= 2

    if (!checkDeadTrackers && currState.subscriptions.length === 0) return

    const bikes: BikeResponse[] = await fetchBikes()

    if (checkDeadTrackers) {
      const usableBikes = bikes.filter(
        (bike) =>
          bike.trackers.length !== 0 &&
          bike.availability_status === 'available' &&
          bike.state === 'usable',
      )

      for (const bike of usableBikes) {
        const chosenTracker = coalesceTracker(bike)

        if (chosenTracker != undefined) {
          if (
            DateTime.now().diff(
              DateTime.fromISO(chosenTracker.last_reported),
              'hours',
            ).hours >= 24
          ) {
            // 24h offline
            deadTrackerCooldown = DateTime.now()
            await sendMessage(
              ADMIN_CHAT_ID,
              `Das Bike mit der Nummer ${bike.bike_number} ist online, aber hat seit über einen Tag kein Tracker Update mehr gesendet!`,
            )
            await sleep(2000)
          }
        }
      }
    }

    const bikeSubscriptions: BikeSubscription[] = currState.subscriptions

    for (const subscription of bikeSubscriptions) {
      const bike: BikeResponse | undefined = bikes.find(
        (bike) => Number(bike.bike_number) === subscription.id,
      )
      const chosenTracker = coalesceTracker(bike)

      if (
        bike != undefined &&
        chosenTracker != undefined &&
        subscription.lat !== chosenTracker.lat &&
        subscription.lng !== chosenTracker.lng
      ) {
        await stateHandler.updateSubscription(
          subscription.id,
          chosenTracker.lat,
          chosenTracker.lng,
        )

        await sendMessage(
          ADMIN_CHAT_ID,
          `Neue Position von Bike ${subscription.id}:\n(${DateTime.fromISO(chosenTracker.last_reported).toFormat('HH:mm:ss – dd.MM.yy (ZZZZ)')})`,
        )
        await sendLocationMessage(
          ADMIN_CHAT_ID,
          chosenTracker.lat,
          chosenTracker.lng,
        )
      }
    }
  } catch (err) {
    logger.error(
      { err },
      'Error during doTrackerDeadAndSubscriptionsCheck loop',
    )
  }
}

const activeLiveLocation = await stateHandler.getLiveLocation()
if (activeLiveLocation !== null) {
  const bikeNumber = Number(activeLiveLocation.bikeNumber)

  startLiveLocationTimer(bikeNumber)
  await sendLiveLocation(bikeNumber)
}

bot.on('polling_error', (err) => {
  logger.error({ err }, 'Telegram bot polling error')
})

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

const pollingTasks = [
  doUpdate,
  doAllTrackerOfflineCheck,
  doTrackerDeadAndSubscriptionsCheck,
]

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
