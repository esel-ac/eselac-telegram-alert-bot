import moment from 'moment-timezone'
import * as cron from 'node-cron'
import Parser from 'rss-parser'
import { bot } from './commands.js'
import { StateHandler } from './state.js'
import { BikeResponse, State } from './types.js'
import { fetchBikes, fetchWikiDocument, getOption, sendMessage } from './utils.js'

moment.tz.setDefault('Europe/Berlin')
moment.locale('de-DE')

let mentionCooldown: moment.Moment = moment()
let deadTrackerCooldown: moment.Moment = moment()

const parser = new Parser({
  headers: {
    Authorization: 'Token ' + process.env.ESEL_TOKEN,
    Accept: 'application/json'
  }
})

let lastUpdate: moment.Moment = moment()
const stateHandler: StateHandler = new StateHandler()

const doUpdate = async () => {
  const feed = await parser.parseURL(
    process.env.ENDPOINT + 'maintenance/logentryfeed?format=json'
  )
  const relevantItems = feed.items.filter(e =>
    ((e.content ?? '').includes('moved above threshold without Rent') || (e.content ?? '').includes('geofence')) &&
    moment(e.isoDate as string).isAfter(lastUpdate))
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
    .map(e => moment(e.isoDate as string))
    .reduce((a, b) => {
      return a.isBefore(b) ? b : a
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
      let date: moment.Moment = moment()

      const document = await fetchWikiDocument(baseurl, process.env.WIKI_TOKEN ?? '', b.wiki_link.split('/')[b.wiki_link.split('/').length - 1])

      if (document.data != null) {
        const inspection = getOption('inspection', document.data.text).split('.')

        const day = parseInt(inspection[0])
        const month = parseInt(inspection[1])
        const year = inspection[2].length === 2 ? parseInt(inspection[2]) + 2000 : parseInt(inspection[2])

        date = moment([year, month - 1, day])
      }

      const lastInspectionTimeDiff: number = moment().diff(date, 'days')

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
  if (moment().diff(mentionCooldown, 'hours') >= 2) {
    let bikes: BikeResponse[] = await fetchBikes(process.env.ENDPOINT ?? '', process.env.ESEL_TOKEN ?? '')

    bikes = bikes.filter((b) => b.trackers.length !== 0)

    if (bikes.every((b) => moment().diff(moment(b.trackers[0].last_reported), 'minutes') > Number(process.env.TRACKER_OFFLINE_THRESHOLD_MINUTES))) {
      const users = (process.env.USERS_TO_MENTION ?? '').split(',').map((u) => '@' + u.trim()).join(' ')

      sendMessage(process.env.CHAT_ID ?? '', users + ' Tracker down!')
      mentionCooldown = moment()
    }
  }
}

const doTrackerDeadAndSubscriptionsCheck = async (): Promise<void> => {
  const currState: State = await stateHandler.getState()

  if (moment().diff(deadTrackerCooldown, 'hours') >= 2) {
    let bikes: BikeResponse[] = await fetchBikes(process.env.ENDPOINT ?? '', process.env.ESEL_TOKEN ?? '')

    bikes = bikes.filter((b) => b.trackers.length !== 0 && b.availability_status === 'available' && b.state === 'usable')

    bikes.forEach(async b => {
      if (moment().diff(moment(b.trackers[0].last_reported), 'hours') >= 24) { // 24h offline
        deadTrackerCooldown = moment()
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

        await sendMessage(process.env.CHAT_ID ?? '', `Neue Position von Bike ${sub.id}:\n(${moment(bike.trackers[0].last_reported).format('HH:MM:ss – DD.MM.YY (zz)')})`)
        await bot.sendLocation(process.env.CHAT_ID ?? '', bike.trackers[0].lat, bike.trackers[0].lng)
      }
    }
  }
}

await stateHandler.getState()

bot.on('polling_error', (msg) => console.error(moment().format('YYYY-MM-DD - HH:MM:ss') + ': ' + msg))

cron.schedule('0 12 * * *', () => { doBikesCheck() }, { runOnInit: false, timezone: 'Europe/Berlin' })

doUpdate()
doAllTrackerOfflineCheck()
doTrackerDeadAndSubscriptionsCheck()
setInterval(doUpdate, Number(process.env.POLLING_INTERVAL) * 1000)
setInterval(doAllTrackerOfflineCheck, Number(process.env.POLLING_INTERVAL) * 1000)
setInterval(doTrackerDeadAndSubscriptionsCheck, Number(process.env.POLLING_INTERVAL) * 1000)
