import { CronJob } from 'cron'
import { DateTime, Settings } from 'luxon'
import Parser from 'rss-parser'
import { fetchBikes } from './api/eselApi.js'
import { logger } from './api/logger.js'
import { fetchWikiDocument, getOption } from './api/wikiApi.js'
import { BikeResponseBeta, fetchBikesBeta } from './beta.js'
import { bot } from './commands.js'
import { StateHandler } from './state.js'
import { sendLiveLocation, sendMessage } from './telegram/helpers.js'
import {
  BikeResponse,
  BikeSubscription,
  DocumentResponse,
  State,
} from './types.js'

Settings.defaultZone = 'Europe/Berlin'
Settings.defaultLocale = 'de-DE'

let mentionCooldown: DateTime = DateTime.now()
let deadTrackerCooldown: DateTime = DateTime.now()

const parser: Parser = new Parser({
  headers: {
    Authorization: 'Token ' + (process.env.ESEL_TOKEN ?? ''),
    Accept: 'application/json',
  },
})

let lastUpdate: DateTime = DateTime.now()
const stateHandler: StateHandler = new StateHandler()

const doUpdate = async () => {
  try {
    const feed: Record<string, unknown> &
      Parser.Output<Record<string, unknown>> = await parser.parseURL(
      (process.env.ENDPOINT ?? '') + 'maintenance/logentryfeed?format=json',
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
      const bikes: BikeResponseBeta[] = await fetchBikesBeta(
        process.env.BETA_ENDPOINT ?? '',
        process.env.BETA_ENDPOINT_WEBHOOK_SECRET ?? '',
      )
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
          let bikeLocsLink = ''

          bikeLocsLink = `\n${process.env.BETA_ENDPOINT ?? ''}/admin/locations?filter=bikeNumber:${bikeID}`

          await sendMessage(
            process.env.ADMIN_CHAT_ID ?? '',
            content + bikeLocsLink,
            {
              parse_mode: 'HTML',
            },
          )

          // Look up the location of the bike and send a telegram location along with the message
          const location: [number, number] = bikes
            .filter((bike) => bike.bikeNumber === bikeID)
            .map((bike) => [
              bike.tracker.rawLocation?.lat,
              bike.tracker.rawLocation?.lng,
            ])[0] as [number, number]

          await bot.sendLocation(process.env.ADMIN_CHAT_ID ?? '', ...location)
          await new Promise((resolve) => setTimeout(resolve, 2000))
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
    let msg = ''
    const bikeInspections: { bike: string; time: number }[] = []

    let bikes: BikeResponse[] = await fetchBikes(
      process.env.ENDPOINT ?? '',
      process.env.ESEL_TOKEN ?? '',
    )

    bikes = bikes.filter(
      (bike) =>
        bike.wiki_link != null &&
        bike.wiki_link !== '' &&
        bike.availability_status === 'available',
    )

    for (const bike of bikes) {
      if (bike.wiki_link != null) {
        const baseurl: string = bike.wiki_link.split('//')[1].split('/')[0]
        let date: DateTime = DateTime.now()

        const document: DocumentResponse = await fetchWikiDocument(
          baseurl,
          process.env.WIKI_TOKEN ?? '',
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

        if (
          lastInspectionTimeDiff >=
          Number(process.env.BIKE_INSPECTION_THRESHOLD_DAYS)
        ) {
          bikeInspections.push({
            bike: bike.bike_number,
            time: lastInspectionTimeDiff,
          })
        }
      }
    }

    if (bikeInspections.length > 0) {
      msg =
        'Die folgenden Esel wurden schon seit *' +
        (process.env.BIKE_INSPECTION_THRESHOLD_DAYS ?? '') +
        `* Tagen nicht mehr inspiziert: (${bikeInspections.length})\n`
    }

    bikeInspections
      .sort((a, b) => b.time - a.time)
      .forEach((inspection) => {
        msg += `- *${inspection.bike}:* Letzte Inspektion vor ${inspection.time} Tagen\n`
      })

    if (bikeInspections.length > 0) {
      await sendMessage(process.env.ADMIN_ANNOUNCEMENTS_CHANNEL_ID ?? '', msg, {
        parse_mode: 'Markdown',
      })

      for (const inspection of bikeInspections) {
        const bike = bikes.find((bike) => bike.bike_number === inspection.bike)

        if (bike !== undefined) {
          await bot.sendLocation(
            process.env.ADMIN_ANNOUNCEMENTS_CHANNEL_ID ?? '',
            bike.trackers[0].lat,
            bike.trackers[0].lng,
          )
          await new Promise((resolve) => setTimeout(resolve, 2000))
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
      const bikes: BikeResponseBeta[] = await fetchBikesBeta(
        process.env.BETA_ENDPOINT ?? '',
        process.env.BETA_ENDPOINT_WEBHOOK_SECRET ?? '',
      )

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
              ).minutes > Number(process.env.TRACKER_OFFLINE_THRESHOLD_MINUTES),
          )
      ) {
        const users: string = (process.env.USERS_TO_MENTION ?? '')
          .split(',')
          .map((user) => '@' + user.trim())
          .join(' ')

        await sendMessage(
          process.env.ADMIN_CHAT_ID ?? '',
          users + ' Tracker down!',
        )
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

    if (DateTime.now().diff(deadTrackerCooldown, 'hours').hours >= 2) {
      let bikes: BikeResponse[] = await fetchBikes(
        process.env.ENDPOINT ?? '',
        process.env.ESEL_TOKEN ?? '',
      )

      bikes = bikes.filter(
        (bike) =>
          bike.trackers.length !== 0 &&
          bike.availability_status === 'available' &&
          bike.state === 'usable',
      )

      for (const bike of bikes) {
        if (
          DateTime.now().diff(
            DateTime.fromISO(bike.trackers[0].last_reported),
            'hours',
          ).hours >= 24
        ) {
          // 24h offline
          deadTrackerCooldown = DateTime.now()
          await sendMessage(
            process.env.ADMIN_CHAT_ID ?? '',
            `Das Bike mit der Nummer ${bike.bike_number} ist online, aber hat seit über einen Tag kein Tracker Update mehr gesendet!`,
          )
          await new Promise((resolve) => setTimeout(resolve, 2000))
        }
      }
    }

    if (currState.subscriptions.length !== 0) {
      const bikes: BikeResponse[] = await fetchBikes(
        process.env.ENDPOINT ?? '',
        process.env.ESEL_TOKEN ?? '',
      )
      const bikeSubscriptions: BikeSubscription[] = currState.subscriptions

      for (const subscription of bikeSubscriptions) {
        const bike: BikeResponse | undefined = bikes.find(
          (bike) => Number(bike.bike_number) === subscription.id,
        )

        if (
          bike != undefined &&
          subscription.lat !== bike.trackers[0].lat &&
          subscription.lng !== bike.trackers[0].lng
        ) {
          await stateHandler.updateSubscription(
            subscription.id,
            bike.trackers[0].lat,
            bike.trackers[0].lng,
          )

          await sendMessage(
            process.env.ADMIN_CHAT_ID ?? '',
            `Neue Position von Bike ${subscription.id}:\n(${DateTime.fromISO(bike.trackers[0].last_reported).toFormat('HH:mm:ss – dd.MM.yy (ZZZZ)')})`,
          )
          await bot.sendLocation(
            process.env.ADMIN_CHAT_ID ?? '',
            bike.trackers[0].lat,
            bike.trackers[0].lng,
          )
          await new Promise((resolve) => setTimeout(resolve, 2000))
        }
      }
    }
  } catch (err) {
    logger.error(
      { err },
      'Error during doTrackerDeadAndSubscriptionsCheck loop',
    )
  }
}

await stateHandler.getState()

const activeLiveLocation = await stateHandler.getLiveLocation()
if (activeLiveLocation !== null) {
  const bikeNumber = Number(activeLiveLocation.bikeNumber)
  const interval = Number(
    setInterval(sendLiveLocation, 60 * 1000, bikeNumber, false, undefined),
  )

  await sendLiveLocation(bikeNumber, false, interval)
}

bot.on('polling_error', (err) => {
  logger.error({ err }, 'Telegram bot polling error')
})

new CronJob(
  '0 12 * * *',
  Number(process.env.INSPECTION_ALERT) === 1 ?
    async () => doBikesCheck()
  : () => {
      // noop
    },
  null,
  true,
  'Europe/Berlin',
  null,
  false,
)

try {
  await doUpdate()
  await doAllTrackerOfflineCheck()
  await doTrackerDeadAndSubscriptionsCheck()
} catch (err) {
  logger.fatal({ err }, 'Failed to complete initial startup checks')
}
setInterval(doUpdate, Number(process.env.POLLING_INTERVAL) * 1000)
setInterval(
  doAllTrackerOfflineCheck,
  Number(process.env.POLLING_INTERVAL) * 1000,
)
setInterval(
  doTrackerDeadAndSubscriptionsCheck,
  Number(process.env.POLLING_INTERVAL) * 1000,
)

logger.info('Bot successfully started!')
