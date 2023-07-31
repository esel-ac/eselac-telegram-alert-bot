import dotenv from 'dotenv'
import Parser from 'rss-parser'
import TelegramBot from 'node-telegram-bot-api'
import fetch from 'node-fetch'
dotenv.config()

let intervalID
let locID
let currLoc = { lat: 0.0, lng: 0.0, time: '' }

const parser = new Parser({
  headers: {
    Authorization: 'Token ' + process.env.ESEL_TOKEN,
    Accept: 'application/json'
  }
})

const bot = new TelegramBot(process.env.BOT_TOKEN, { polling: true })
let lastUpdate = new Date()

const doUpdate = async () => {
  const feed = await parser.parseURL(
    process.env.ENDPOINT + 'logentryfeed?format=json'
  )
  const relevant_items = feed.items.filter(e => {
    return (
      (e.content.indexOf('moved above threshold without Rent') >= 0 ||
        e.content.indexOf('geofence') >= 0) &&
      new Date(e.isoDate) > lastUpdate
    )
  })
  if (relevant_items.length > 0) {
    // Obtain a copy of all bike locations, we're gonna need it later
    const bikes = await fetch(process.env.ENDPOINT + 'mapdata', {
      headers: {
        Authorization: 'Token ' + process.env.ESEL_TOKEN,
        Accept: 'application/json'
      }
    }).then(res => res.json())

    relevant_items
      .map(e => e.content)
      .forEach(msg => {
        const bikeId = msg.match(/\d{4}/g)[0]
        const bikePK = msg.match(/\/admin\/bikesharing\/bike\/(\d*)/)
        let bikeLocsLink = ''
        if (bikePK !== null) {
          bikeLocsLink =
            '\nhttps://di.esel.ac/admin/bikesharing/location/?bike__id__exact=' +
            bikePK[1] +
            '&o=-5'
        }
        bot.sendMessage(process.env.CHAT_ID, msg + bikeLocsLink, {
          parse_mode: 'HTML'
        })
        if (bikeId !== undefined) {
          // Look up the location of the bike and send a telegram location along with the message
          const loc = bikes
            .filter(e => e.bike_number === bikeId)
            .map(e => [e.trackers[0].lat, e.trackers[0].lng])[0]
          if (loc !== undefined) {
            bot.sendLocation(process.env.CHAT_ID, ...loc)
          }
        }
      })
  }
  lastUpdate = relevant_items
    .map(e => new Date(e.isoDate))
    .reduce((a, b) => {
      return a < b ? b : a
    }, lastUpdate) // Give maximum or keep current last update
}

const sendLiveLocation = async (bikenr, start = false) => {
  const bikes = await fetch(process.env.ENDPOINT + 'mapdata', {
    headers: {
      Authorization: 'Token ' + process.env.ESEL_TOKEN,
      Accept: 'application/json'
    }
  }).then(res => res.json())

  const bike = bikes.filter(e => e.bike_number == bikenr)[0]

  if (start) {
    const msg = bot.sendLocation(
      process.env.CHAT_ID,
      bike.trackers[0].lat,
      bike.trackers[0].lng,
      { live_period: 86400 }
    )
    locID = await msg.then(res => res.message_id)
    currLoc = { lat: bike.trackers[0].lat, lng: bike.trackers[0].lng, time: new Date(Date.parse(bike.trackers[0].last_reported)).toLocaleString('de-DE') }
  } else {
    if (bike.trackers[0].lat !== currLoc.lat && bike.trackers[0].lng !== currLoc.lng) {
      bot.editMessageLiveLocation(bike.trackers[0].lat, bike.trackers[0].lng, {
        chat_id: process.env.CHAT_ID,
        message_id: locID
      })
      currLoc = { lat: bike.trackers[0].lat, lng: bike.trackers[0].lng, time: new Date(Date.parse(bike.trackers[0].last_reported)).toLocaleString('de-DE') }
    }
  }
}

bot.onText(/\/follow_bike (.+)/, async (msg, match) => {
  if (msg.chat.id == process.env.CHAT_ID) {
    if (intervalID) {
      bot.sendMessage(
        process.env.CHAT_ID,
        'There is already one Live Location Tracking running. Telegram only allows one specific Live Location per user.'
      )
    } else {
      const bikes = await fetch(process.env.ENDPOINT + 'mapdata', {
        headers: {
          Authorization: 'Token ' + process.env.ESEL_TOKEN,
          Accept: 'application/json'
        }
      }).then(res => res.json())

      const bike = bikes.filter(e => e.bike_number == match[1])[0]

      if (!bike) {
        bot.sendMessage(
          process.env.CHAT_ID,
          `Bike with number ${match[1]} not found.`
        )
      } else {
        bot.sendMessage(
          process.env.CHAT_ID,
          `Sending of live locations for bike ${match[1]} started. Send /stop to stop.`
        )
        await sendLiveLocation(match[1], true)
        intervalID = setInterval(sendLiveLocation, 60 * 1000, match[1])
      }
    }
  }
})

bot.onText(/^\/follow_bike$/, msg => {
  if (msg.chat.id == process.env.CHAT_ID) {
    if (intervalID) {
      bot.sendMessage(
        process.env.CHAT_ID,
        'There is already one Live Location Tracking running. Telegram only allows one specific Live Location per user.'
      )
    } else {
      bot.sendMessage(process.env.CHAT_ID, 'You need to provide a bike number.')
    }
  }
})

bot.onText(/\/stop/, (msg, match) => {
  if (msg.chat.id == process.env.CHAT_ID) {
    if (!intervalID) {
      bot.sendMessage(process.env.CHAT_ID, 'There is no Live Location running.')
    } else {
      clearInterval(intervalID)
      intervalID = null
      bot.stopMessageLiveLocation({
        chat_id: process.env.CHAT_ID,
        message_id: locID
      })
      locID = null
      currLoc = { lat: 0.0, lng: 0.0, time: '' }
      bot.sendMessage(process.env.CHAT_ID, 'Live Location stopped.')
    }
  }
})

bot.onText(/\/ping/, async (msg, match) => {
  if (msg.chat.id == process.env.CHAT_ID) {
    await bot.sendMessage(process.env.CHAT_ID, 'I am active in this chat.', { reply_to_message_id: msg.message_id })
    if (currLoc != { lat: 0.0, lng: 0.0, time: '' }) {
      await bot.sendMessage(process.env.CHAT_ID, `The last location of this Live Location was at (${currLoc.lat}, ${currLoc.lng}) at ${currLoc.time}.`, { reply_to_message_id: locID })
    }
  }
})

doUpdate()
setInterval(doUpdate, process.env.POLLING_INTERVAL * 1000)
