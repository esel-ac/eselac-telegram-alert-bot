import * as cron from 'node-cron'
import Parser from 'rss-parser'
import { bot } from './commands.js'
import { StateHandler } from './state.js'
import { BikeResponse, State } from './types.js'
import { fetchBikes, fetchWikiDocument, getOption, sendMessage } from './utils.js'

let mentionCooldown = new Date(0)
let deadTrackerCooldown = new Date(0)

const parser = new Parser({
  headers: {
    Authorization: 'Token ' + process.env.ESEL_TOKEN,
    Accept: 'application/json'
  }
})

let lastUpdate = new Date()
const stateHandler = new StateHandler()

const doUpdate = async () => {
  const feed = await parser.parseURL(
    process.env.ENDPOINT + 'maintenance/logentryfeed?format=json'
  )
  const relevantItems = feed.items.filter(e => {
    return (
      ((e.content ?? '').indexOf('moved above threshold without Rent') >= 0 ||
        (e.content ?? '').indexOf('geofence') >= 0) &&
      new Date(e.isoDate as string) > lastUpdate
    )
  })
  if (relevantItems.length > 0) {
    // Obtain a copy of all bike locations, we're gonna need it later
    const bikes: BikeResponse[] = await fetchBikes(process.env.ENDPOINT ?? '', process.env.ESEL_TOKEN ?? '')

    relevantItems
      .map(e => e.content)
      .forEach(msg => {
        if (msg !== undefined) {
          const bikeId = (msg.match(/\d{4}/g) ?? [])[0]
          const bikePK = msg.match(/\/admin\/bikesharing\/bike\/(\d*)/)
          let bikeLocsLink = ''
          if (bikePK != null) {
            bikeLocsLink =
              '\nhttps://di.esel.ac/admin/bikesharing/location/?bike__id__exact=' +
              bikePK[1] +
              '&o=-5'
          }
          sendMessage(process.env.CHAT_ID ?? '', msg + bikeLocsLink, {
            parse_mode: 'HTML'
          })
          if (bikeId !== undefined) {
            // Look up the location of the bike and send a telegram location along with the message
            const loc: [number, number] = bikes
              .filter(e => e.bike_number === bikeId)
              .map(e => [e.trackers[0].lat, e.trackers[0].lng])[0] as [number, number]
            if (loc !== undefined) {
              bot.sendLocation(process.env.CHAT_ID ?? '', ...loc)
            }
          }
        }
      })
  }
  lastUpdate = relevantItems
    .map(e => new Date(e.isoDate as string))
    .reduce((a, b) => {
      return a < b ? b : a
    }, lastUpdate) // Give maximum or keep current last update
}

const doBikesCheck = async () => {
  let msg: string = ''
  const bikeInspections = []

  let bikes: BikeResponse[] = await fetchBikes(process.env.ENDPOINT ?? '', process.env.ESEL_TOKEN ?? '')

  bikes = bikes
    .filter(bike => bike.wiki_link != null && bike.wiki_link !== '' && bike.availability_status === 'available')

  for (const b of bikes) {
    if (b.wiki_link != null) {
      const baseurl = b.wiki_link.split('//')[1].split('/')[0]
      let date: Date = new Date(0)

      const document = await fetchWikiDocument(baseurl, process.env.WIKI_TOKEN ?? '', b.wiki_link.split('/')[b.wiki_link.split('/').length - 1])

      if (document.data != null) {
        const inspection = getOption('inspection', document.data.text).split('.')

        const day = parseInt(inspection[0])
        const month = parseInt(inspection[1])
        const year = inspection[2].length === 2 ? parseInt(inspection[2]) + 2000 : parseInt(inspection[2])

        date = new Date(year, month - 1, day)
      }

      const lastInspectionTimeDiff = Math.floor((Date.now() - date.getMilliseconds()) / (1000 * 60 * 60 * 24))

      if (lastInspectionTimeDiff >= Number(process.env.BIKE_INSPECTION_THRESHOLD)) {
        bikeInspections.push({ bike: b.bike_number, time: lastInspectionTimeDiff })
      }
    }
  }

  if (bikeInspections.length > 0) {
    msg = 'Die folgenden Esel wurden schon seit *' + process.env.BIKE_INSPECTION_THRESHOLD + '* Tagen nicht mehr inspiziert:\n'
  }

  bikeInspections.forEach((e) => {
    msg += '- *' + e.bike + ':* Letzte Inspektion vor ' + e.time + ' Tagen\n'
  })

  if (bikeInspections.length > 0) {
    await sendMessage(process.env.CHANNEL_ID ?? '', msg, { parse_mode: 'Markdown' })

    bikeInspections.forEach(async (e) => {
      const bike = bikes.find((b) => b.bike_number === e.bike)

      if (bike !== undefined) {
        await bot.sendLocation(process.env.CHANNEL_ID ?? '', bike.trackers[0].lat, bike.trackers[0].lng)
      }
    })
  }
}

const doAllTrackerOfflineCheck = async (): Promise<void> => {
  if ((Date.now() - mentionCooldown.getMilliseconds()) >= 60 * 1000 * 60 * 2) {
    let bikes: BikeResponse[] = await fetchBikes(process.env.ENDPOINT ?? '', process.env.ESEL_TOKEN ?? '')

    bikes = bikes.filter((b) => b.trackers.length !== 0)

    if (bikes.every((b) => (Date.now() - Date.parse(b.trackers[0].last_reported)) > 60 * 1000 * Number(process.env.TRACKER_OFFLINE_THRESHOLD_MINUTES))) {
      const users = (process.env.USERS_TO_MENTION ?? '').split(',').map((u) => '@' + u.trim()).join(' ')

      sendMessage(process.env.CHAT_ID ?? '', users + ' Tracker down!')
      mentionCooldown = new Date(Date.now())
    }
  }
}

const doTrackerDeadAndSubscriptionsCheck = async (): Promise<void> => {
  const currState: State = await stateHandler.getState()

  if (Date.now() - deadTrackerCooldown.getMilliseconds() >= 60 * 1000 * 60 * 2) {
    let bikes: BikeResponse[] = await fetchBikes(process.env.ENDPOINT ?? '', process.env.ESEL_TOKEN ?? '')

    bikes = bikes.filter((b) => b.trackers.length !== 0 && b.availability_status === 'available' && b.state === 'usable')

    bikes.forEach(async b => {
      if ((Date.now() - Date.parse(b.trackers[0].last_reported)) > 60 * 1000 * 60 * 24) { // 24h offline
        deadTrackerCooldown = new Date(Date.now())
        await sendMessage(process.env.CHAT_ID ?? '', `Das Bike mit der Nummer ${b.bike_number} ist online, aber hat seit über einen Tag kein Tracker Update mehr gesendet!`)
      }
    })
  }

  if (currState.subscriptions.length !== 0) {
    const bikes: BikeResponse[] = await fetchBikes(process.env.ENDPOINT ?? '', process.env.ESEL_TOKEN ?? '')
    const bikeSubscriptions = currState.subscriptions

    for (const sub of bikeSubscriptions) {
      const bike = bikes.filter(e => Number(e.bike_number) === sub.id)[0]

      if (sub.lat !== bike.trackers[0].lat && sub.lng !== bike.trackers[0].lng) {
        stateHandler.updateSubscription(sub.id, bike.trackers[0].lat, bike.trackers[0].lng)

        await sendMessage(process.env.CHAT_ID ?? '', `Neue Position von Bike ${sub.id}:\n(${new Date(bike.trackers[0].last_reported).toLocaleString('de-DE', { timeZoneName: 'short' })})`)
        await bot.sendLocation(process.env.CHAT_ID ?? '', bike.trackers[0].lat, bike.trackers[0].lng)
      }
    }
  }
}

await stateHandler.getState()

bot.on('polling_error', (msg) => console.error(new Date(Date.now()).toLocaleString() + ': ' + msg))

cron.schedule('0 12 * * *', () => { doBikesCheck() }, { runOnInit: false, timezone: 'Europe/Berlin' })

doUpdate()
doAllTrackerOfflineCheck()
doTrackerDeadAndSubscriptionsCheck()
setInterval(doUpdate, Number(process.env.POLLING_INTERVAL) * 1000)
setInterval(doAllTrackerOfflineCheck, Number(process.env.POLLING_INTERVAL) * 1000)
setInterval(doTrackerDeadAndSubscriptionsCheck, Number(process.env.POLLING_INTERVAL) * 1000)
