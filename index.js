import dotenv from 'dotenv'
import Parser from 'rss-parser'
import TelegramBot from 'node-telegram-bot-api'
import fetch from 'node-fetch'
import * as cron from 'node-cron'

dotenv.config()

let intervalID
let locID
let currLoc = { lat: 0, lng: 0, time: '' }
let mentionCooldown = new Date(null)
let deadTrackerCooldown = new Date(null)
let bikeSubscriptions = []
const lastSubscriptionsLocations = []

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
    process.env.ENDPOINT + 'maintenance/logentryfeed?format=json'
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
    const bikes = await fetch(process.env.ENDPOINT + 'maintenance/mapdata', {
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
        sendMessage(process.env.CHAT_ID, msg + bikeLocsLink, {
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
  const bikes = await fetch(process.env.ENDPOINT + 'maintenance/mapdata', {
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
    currLoc = {
      lat: bike.trackers[0].lat,
      lng: bike.trackers[0].lng,
      time: new Date(Date.parse(bike.trackers[0].last_reported)).toLocaleString(
        'de-DE'
      )
    }
  } else {
    if (
      bike.trackers[0].lat !== currLoc.lat &&
      bike.trackers[0].lng !== currLoc.lng
    ) {
      bot.editMessageLiveLocation(bike.trackers[0].lat, bike.trackers[0].lng, {
        chat_id: process.env.CHAT_ID,
        message_id: locID
      })
      currLoc = {
        lat: bike.trackers[0].lat,
        lng: bike.trackers[0].lng,
        time: new Date(
          Date.parse(bike.trackers[0].last_reported)
        ).toLocaleString('de-DE')
      }
    }
  }
}

bot.onText(/\/follow_bike \d\d\d\d *$/, async (msg, match) => {
  if (msg.chat.id == process.env.CHAT_ID) {
    if (intervalID) {
      sendMessage(
        process.env.CHAT_ID,
        'There is already one Live Location Tracking running. Telegram only allows one specific Live Location per user.'
      )
    } else {
      const bikes = await fetch(process.env.ENDPOINT + 'maintenance/mapdata', {
        headers: {
          Authorization: 'Token ' + process.env.ESEL_TOKEN,
          Accept: 'application/json'
        }
      }).then(res => res.json())

      const bike = bikes.filter(e => e.bike_number == match[0].split(' ')[1])[0]

      if (!bike) {
        sendMessage(
          process.env.CHAT_ID,
          `Bike with number ${match[0].split(' ')[1]} not found.`
        )
      } else {
        sendMessage(
          process.env.CHAT_ID,
          `Sending of live locations for bike ${match[0].split(' ')[1]} started. Send /stop to stop.`
        )
        await sendLiveLocation(match[0].split(' ')[1], true)
        intervalID = setInterval(sendLiveLocation, 60 * 1000, match[0].split(' ')[1])
      }
    }
  }
})

bot.onText(/\/stop *.*/, (msg, match) => {
  if (msg.chat.id == process.env.CHAT_ID) {
    if (!intervalID) {
      sendMessage(process.env.CHAT_ID, 'There is no Live Location running.')
    } else {
      clearInterval(intervalID)
      intervalID = null
      bot.stopMessageLiveLocation({
        chat_id: process.env.CHAT_ID,
        message_id: locID
      })
      locID = null
      currLoc = { lat: 0, lng: 0, time: '' }
      sendMessage(process.env.CHAT_ID, 'Live Location stopped.')
    }
  }
})

bot.onText(/\/ping *.*/, async (msg, match) => {
  if (msg.chat.id == process.env.CHAT_ID) {
    await sendMessage(process.env.CHAT_ID, 'I am active in this chat.', {
      reply_to_message_id: msg.message_id
    })

    if (currLoc.lat != 0 && currLoc.lng != 0 && currLoc.time != '') {
      await sendMessage(
        process.env.CHAT_ID,
        `The last location of this Live Location was at (${currLoc.lat}, ${currLoc.lng}) at ${currLoc.time}.`,
        { reply_to_message_id: locID }
      )
    }
  }
})

const doBikesCheck = async () => {
  let msg
  const bikeInspections = []

  let bikes = await fetch(process.env.ENDPOINT + 'maintenance/mapdata', {
    headers: {
      Authorization: 'Token ' + process.env.ESEL_TOKEN,
      Accept: 'application/json'
    }
  }).then(res => res.json())

  bikes = bikes
    .filter(bike => bike.wiki_link != null && bike.wiki_link != '' && bike.availability_status == 'available')

  for (const b of bikes) {
    const baseurl = b.wiki_link.split('//')[1].split('/')[0]

    const date = await fetch('https://' + baseurl + '/api/documents.info',
      {
        method: 'POST',
        headers:
        {
          Authorization: 'Bearer ' + process.env.WIKI_TOKEN,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({ shareId: b.wiki_link.split('/')[b.wiki_link.split('/').length - 1] })
      }).then(async (res) => res.json()
      .then(res => {
        const inspection = getOption('inspection', res.data.text).split('.')

        const day = parseInt(inspection[0])
        const month = parseInt(inspection[1])
        const year = inspection[2].length == 2 ? parseInt(inspection[2]) + 2000 : parseInt(inspection[2])

        return new Date(year, month - 1, day)
      }))

    const lastInspectionTimeDiff = Math.floor((Date.now() - date) / (1000 * 60 * 60 * 24))

    if (lastInspectionTimeDiff >= process.env.BIKE_INSPECTION_THRESHOLD) {
      bikeInspections.push({ bike: b.bike_number, time: lastInspectionTimeDiff })
    }
  }

  if (bikeInspections.length > 0) {
    msg = 'Die folgenden Esel wurden schon seit *' + process.env.BIKE_INSPECTION_THRESHOLD + '* Tagen nicht mehr inspiziert:\n'
  }

  bikeInspections.forEach((e) => {
    msg += '- *' + e.bike + ':* Letzte Inspektion vor ' + e.time + ' Tagen\n'
  })

  if (bikeInspections.length > 0) {
    await sendMessage(process.env.CHANNEL_ID, msg, { parse_mode: 'Markdown' })

    bikeInspections.forEach(async (e) => {
      const bike = bikes.find((b) => b.bike_number == e.bike)

      await bot.sendLocation(process.env.CHANNEL_ID, bike.trackers[0].lat, bike.trackers[0].lng)
    })
  }
}

const getOption = (option = 'inspection', text) => {
  let searchString = ''
  switch (option) {
    case 'inspection':
      searchString = 'Letzte Inspektion'
      break
    case 'repair':
      searchString = 'Letzte Reparatur'
      break
  }

  const tableToEndString = text.slice(text.indexOf('|'))
  const tableString = tableToEndString.slice(0, tableToEndString.indexOf('#'))

  const resOption = tableString.split('\n')
    .find((e) => e.includes(searchString))
    .split('|')[2].trim()

  return resOption
}

/**
 * @param {String} text
 * @param {String} set
 * @returns {String}
 */
const setOption = (option = 'inspection', text, set) => {
  let cellTitle
  switch (option) {
    case 'inspection':
      cellTitle = 'Letzte Inspektion'
      break
    case 'repair':
      cellTitle = 'Letzte Reparatur'
  }

  const searchString = getOption(option, text)

  let resText = text
  const regex = new RegExp('.*\\| *' + cellTitle + ' *\\| *' + searchString.replaceAll('.', '\\.') + ' *\\|.*')

  resText = resText.replace(regex, '| ' + cellTitle + ' | ' + set + ' |')

  return resText
}

/**
 * @param {String} event
 * @param {TelegramBot.ChatId} chatId
 * @param {TelegramBot.Message} msg
 */
const handleAPIEvent = async (event, chatId = process.env.CHAT_ID, msg) => {
  const match = msg.text.split(' ')

  switch (event) {
    case 'changeLockCode': {
      const bikes = await fetch(process.env.ENDPOINT + 'maintenance/mapdata', {
        headers: {
          Authorization: 'Token ' + process.env.ESEL_TOKEN,
          Accept: 'application/json'
        }
      }).then(async res => res.json())

      const bike = bikes.filter(e => e.bike_number == match[1])[0]

      if (!bike) {
        const sentmsg = await sendMessage(
          chatId,
              `Bike with number ${match[1]} not found.`
        )

        await new Promise(resolve => setTimeout(resolve, 3000))

        bot.deleteMessage(
          chatId,
          sentmsg.message_id)

        bot.deleteMessage(
          chatId,
          msg.message_id)
      } else {
        const lockResponse = await fetch(process.env.ENDPOINT + 'lock/get_lock_from_bike_number', {
          method: 'POST',
          headers: {
            Authorization: 'Token ' + process.env.ESEL_TOKEN,
            'Content-Type': 'application/json',
            Accept: 'application/json'
          },
          body: JSON.stringify({ bike_number: bike.bike_number })
        }).then(res => res.json())

        let sentmsg

        if (lockResponse.success) {
          const lockId = lockResponse.data.lock.pk

          const changeResponse = await fetch(process.env.ENDPOINT + 'lock/' + lockId + '/change_code', {
            method: 'POST',
            headers: {
              Authorization: 'Token ' + process.env.ESEL_TOKEN,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ code: match[2] })
          }).then(res => res.json())

          if (changeResponse.success) {
            let from

            if ((await bot.getChat(chatId)).type == 'channel') {
              from = msg.author_signature
            } else {
              from = msg.from.first_name
            }

            sentmsg = await sendMessage(chatId, 'Unlock code for the lock of Bike ' + bike.bike_number + ' successfully updated by ' + from + '.')
          } else {
            sentmsg = await sendMessage(chatId, 'There was an error while trying to update the unlock code for the lock of bike ' + bike.bike_number + '.')
          }
        } else {
          sentmsg = await sendMessage(chatId, 'There was an error while trying to fetch the lock of bike ' + bike.bike_number + '.')
        }

        await new Promise(resolve => setTimeout(resolve, 3000))

        if ((await bot.getChat(chatId)).type != 'channel') {
          bot.deleteMessage(
            chatId,
            msg.message_id)

          bot.deleteMessage(
            chatId,
            sentmsg.message_id)

          sendMessage(
            process.env.CHANNEL_ID,
            sentmsg.text)
          return
        }

        bot.deleteMessage(
          chatId,
          msg.message_id)
      }
    }
      break
    case 'getLockCode': {
      const bikes = await fetch(process.env.ENDPOINT + 'maintenance/mapdata', {
        headers: {
          Authorization: 'Token ' + process.env.ESEL_TOKEN,
          Accept: 'application/json'
        }
      }).then(async res => res.json())

      const bike = bikes.filter(e => e.bike_number == match[1])[0]

      if (!bike) {
        const sentmsg = await sendMessage(
          chatId,
                `Bike with number ${match[1]} not found.`
        )

        await new Promise(resolve => setTimeout(resolve, 3000))

        bot.deleteMessage(
          chatId,
          sentmsg.message_id)

        bot.deleteMessage(
          chatId,
          msg.message_id)
      } else {
        const lockResponse = await fetch(process.env.ENDPOINT + 'lock/get_lock_from_bike_number', {
          method: 'POST',
          headers: {
            Authorization: 'Token ' + process.env.ESEL_TOKEN,
            'Content-Type': 'application/json',
            Accept: 'application/json'
          },
          body: JSON.stringify({ bike_number: bike.bike_number })
        }).then(res => res.json())

        let sentmsg

        if (lockResponse.success) {
          sentmsg = await sendMessage(chatId, 'The code of bike ' + bike.bike_number + ' is ' + lockResponse.data.lock.unlock_key + '.')
        } else {
          sentmsg = await sendMessage(chatId, 'There was an error while trying to fetch the lock of bike ' + bike.bike_number + '.')
        }

        await new Promise(resolve => setTimeout(resolve, 3000))

        bot.deleteMessage(
          chatId,
          msg.message_id)

        bot.deleteMessage(
          chatId,
          sentmsg.message_id)
      }
    }
      break
    default:
      break
  }
}

/**
 * @param {String} event
 * @param {TelegramBot.ChatId} chatId
 * @param {TelegramBot.Message} msg
 */
const handleBikeEvent = async (event = 'inspection', chatId = process.env.CHAT_ID, msg) => {
  const match = msg.text.split(' ')

  if ((event == 'inspection' || event == 'repair')) {
    let found = 0
    for (const m of match) {
      if (match.indexOf(m) < 2 || m == '') {
        continue
      } else {
        found = match.indexOf(m)
        break
      }
    }
    const dateRegex = /^(0?[1-9]|[12][0-9]|3[01])[-.](0?[1-9]|1[012])[-.](19|20)?\d\d$/
    if (found != 0 && !dateRegex.test(match[found])) {
      const sentmsg = await sendMessage(chatId, 'The provided Date ' + match[2] + ' is not in a valid Date format. Please conform to dd.MM.yyyy.')

      await new Promise(resolve => setTimeout(resolve, 3000))

      bot.deleteMessage(
        chatId,
        sentmsg.message_id)

      bot.deleteMessage(
        chatId,
        msg.message_id)
      return
    }
  }

  const bikes = await fetch(process.env.ENDPOINT + 'maintenance/mapdata', {
    headers: {
      Authorization: 'Token ' + process.env.ESEL_TOKEN,
      Accept: 'application/json'
    }
  }).then(async res => res.json())

  const bike = bikes.filter(e => e.bike_number == match[1])[0]

  if (!bike) {
    const sentmsg = await sendMessage(
      chatId,
          `Bike with number ${match[1]} not found.`
    )

    await new Promise(resolve => setTimeout(resolve, 3000))

    bot.deleteMessage(
      chatId,
      sentmsg.message_id)

    bot.deleteMessage(
      chatId,
      msg.message_id)
  } else if (!bike.wiki_link) {
    const sentmsg = await sendMessage(
      chatId,
          `Bike with number ${match[1]} has no wiki link provided in the Backend.`
    )

    await new Promise(resolve => setTimeout(resolve, 3000))

    bot.deleteMessage(
      chatId,
      sentmsg.message_id)

    bot.deleteMessage(
      chatId,
      msg.message_id)
  } else {
    const baseurl = bike.wiki_link.split('//')[1].split('/')[0]

    const bikeDocs = await fetch('https://' + baseurl + '/api/documents.list',
      {
        method: 'POST',
        headers:
              {
                Authorization: 'Bearer ' + process.env.WIKI_TOKEN,
                'Content-Type': 'application/json',
                Accept: 'application/json'
              },
        body: JSON.stringify({ limit: 100 })
      }).then(res => res.json())

    const relevantBikeDoc = bikeDocs.data.find(b => b.title.includes(bike.bike_number))
    const relevantBikeDocId = relevantBikeDoc.id
    const relevantBikeDocText = relevantBikeDoc.text

    let newValue
    if (event == 'inspection' || event == 'repair') {
      let found = 0
      for (const m of match) {
        if (match.indexOf(m) < 2 || m == '') {
          continue
        } else {
          found = match.indexOf(m)
          break
        }
      }
      newValue = found != 0 ? match[found] : new Date().toLocaleDateString('de-DE')
    } else {
      newValue = match[2]
    }

    const replaceText = setOption(event, relevantBikeDocText, newValue)

    const response = await fetch('https://' + baseurl + '/api/documents.update',
      {
        method: 'POST',
        headers:
              {
                Authorization: 'Bearer ' + process.env.WIKI_TOKEN,
                'Content-Type': 'application/json',
                Accept: 'application/json'
              },
        body: JSON.stringify({ id: relevantBikeDocId, text: replaceText })
      }).then(res => res.json())

    let sentmsg

    if (response.status == 200 && response.ok) {
      let from
      if ((await bot.getChat(chatId)).type == 'channel') {
        from = msg.author_signature
      } else {
        from = msg.from.first_name
      }
      if (event == 'inspection' || event == 'repair') {
        sentmsg = await sendMessage(chatId, 'Last ' + event.replace(event.charAt(0), event.charAt(0).toLocaleUpperCase()) + ' for Bike ' + bike.bike_number + ' successfully updated to ' + newValue + ' by ' + from + '.')
      } else {
        sentmsg = await sendMessage(chatId, 'Option ' + event.replace(event.charAt(0), event.charAt(0).toLocaleUpperCase()) + ' for bike ' + bike.bike_number + ' successfully updated to ' + newValue + ' by ' + from + '.')
      }
    } else {
      sentmsg = await sendMessage(chatId, 'There was an error while trying to update Bike ' + bike.bike_number + '.')
    }

    await new Promise(resolve => setTimeout(resolve, 3000))

    if ((await bot.getChat(chatId)).type != 'channel') {
      bot.deleteMessage(
        chatId,
        msg.message_id)

      bot.deleteMessage(
        chatId,
        sentmsg.message_id)

      sendMessage(
        process.env.CHANNEL_ID,
        sentmsg.text)
      return
    }

    bot.deleteMessage(
      chatId,
      msg.message_id)
  }
}

bot.on('channel_post', async (msg) => {
  if (msg.chat.id == process.env.CHANNEL_ID) {
    switch (true) {
      case (/\/inspected \d\d\d\d( *$| .*$)/).test(msg.text):
        await handleBikeEvent('inspection', process.env.CHANNEL_ID, msg)
        break
      case (/\/repaired \d\d\d\d( *$| .*$)/).test(msg.text):
        await handleBikeEvent('repair', process.env.CHANNEL_ID, msg)
        break
      case (/\/change_code +\d\d\d\d +\d{4,}/).test(msg.text):
        await handleAPIEvent('changeLockCode', process.env.CHANNEL_ID, msg)
        break
      case (/\/get_code +\d\d\d\d( *$| .*$)/).test(msg.text):
        await handleAPIEvent('getLockCode', process.env.CHANNEL_ID, msg)
        break
      case (/\/repaired( *$| (?!\d\d\d\d( *$| .*$)$))|\/inspected( *$| (?!\d\d\d\d( *$| .*$)))|\/get_code( *$| (?!\d\d\d\d( *$| .*$)))/).test(msg.text): {
        const sentmsg = await sendMessage(
          process.env.CHANNEL_ID,
          'You need to provide a bike ID.'
        )

        await new Promise(resolve => setTimeout(resolve, 3000))

        bot.deleteMessage(
          process.env.CHANNEL_ID,
          sentmsg.message_id)

        bot.deleteMessage(
          process.env.CHANNEL_ID,
          msg.message_id)
      }
        break
      case (/\/change_code( .*$|$)/).test(msg.text): {
        const sentmsg = await sendMessage(
          process.env.CHANNEL_ID,
          'You need to provide a bike ID and a new lock code with at least 4 digits.'
        )

        await new Promise(resolve => setTimeout(resolve, 3000))

        bot.deleteMessage(
          process.env.CHANNEL_ID,
          sentmsg.message_id)

        bot.deleteMessage(
          process.env.CHANNEL_ID,
          msg.message_id)
      }
        break

      default:
        break
    }
  }
}
)

bot.onText(/\/repaired \d\d\d\d( *$| .*$)/, async (msg, match) => {
  if (msg.chat.id == process.env.CHAT_ID) {
    await handleBikeEvent('repair', process.env.CHAT_ID, msg)
  }
})

bot.onText(/\/inspected \d\d\d\d( *$| .*$)/, async (msg, match) => {
  if (msg.chat.id == process.env.CHAT_ID) {
    await handleBikeEvent('inspection', process.env.CHAT_ID, msg)
  }
})

bot.onText(/(\/repaired( *$| (?!\d\d\d\d( *$| .*$)))|\/inspected( *$| (?!\d\d\d\d( *$| .*$)))|\/follow_bike( *$| (?!\d\d\d\d *$))|\/get_code( *$| (?!\d\d\d\d( *$| .*$)))|\/subscribe( *$| (?!\d\d\d\d *$))|\/unsubscribe( *$| (?!\d\d\d\d *$)))/, async (msg, match) => {
  if (msg.chat.id == process.env.CHAT_ID) {
    const sentmsg = await sendMessage(process.env.CHAT_ID, 'You need to provide a Bike ID.')

    await new Promise(resolve => setTimeout(resolve, 3000))

    await bot.deleteMessage(process.env.CHAT_ID, sentmsg.message_id)
    await bot.deleteMessage(process.env.CHAT_ID, msg.message_id)
  }
})

bot.onText(/\/change_code( *$|(?! \d\d\d\d +\d{4,}( *$| .*$)))/, async (msg, match) => {
  if (msg.chat.id == process.env.CHAT_ID) {
    const sentmsg = await sendMessage(
      process.env.CHAT_ID,
      'You need to provide a bike ID and a new lock code with at least 4 digits.'
    )

    await new Promise(resolve => setTimeout(resolve, 3000))

    bot.deleteMessage(
      process.env.CHAT_ID,
      sentmsg.message_id)

    bot.deleteMessage(
      process.env.CHAT_ID,
      msg.message_id)
  }
})

bot.onText(/\/change_code +\d\d\d\d +\d{4,}/, async (msg, match) => {
  if (msg.chat.id == process.env.CHAT_ID) {
    await handleAPIEvent('changeLockCode', process.env.CHAT_ID, msg)
  }
})

bot.onText(/\/get_code +\d\d\d\d( *$| .*$)/, async (msg, match) => {
  if (msg.chat.id == process.env.CHAT_ID) {
    await handleAPIEvent('getLockCode', process.env.CHAT_ID, msg)
  }
})

bot.onText(/\/get_todos */, async (msg, match) => { // only in Chat, not Channel
  if (msg.chat.id == process.env.CHAT_ID) {
    const allDocs = await fetch('https://wiki.esel.ac/api/documents.list',
      {
        method: 'POST',
        headers:
        {
          Authorization: 'Bearer ' + process.env.WIKI_TOKEN,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({ offset: 0, limit: 100 }) // :)
      }).then(res => res.json())

    const toDoDocument = allDocs.data.filter(d => d.title.toLowerCase().includes('todos'))[0]

    sendMessage(process.env.CHAT_ID,
      '```markdown\n' +
    toDoDocument.text.replace(/\[(.+)\]\(.*?\)/g, '$1') + '```'
      , { reply_to_message_id: msg.message_id, parse_mode: 'MarkdownV2' })
  }
})

const doAllTrackerOfflineCheck = async () => {
  if (Date.now() - mentionCooldown >= 60 * 1000 * 60 * 2) {
    let bikes = await fetch(process.env.ENDPOINT + 'maintenance/mapdata', {
      headers: {
        Authorization: 'Token ' + process.env.ESEL_TOKEN,
        Accept: 'application/json'
      }
    }).then(res => res.json())

    bikes = bikes.filter((b) => b.trackers.length != 0)

    if (bikes.every((b) => (Date.now() - Date.parse(b.trackers[0].last_reported)) > 60 * 1000 * process.env.TRACKER_OFFLINE_THRESHOLD_MINUTES)) {
      const users = process.env.USERS_TO_MENTION.split(',').map((u) => '@' + u.trim()).join(' ')

      sendMessage(process.env.CHAT_ID, users + ' Tracker down!')
      mentionCooldown = Date.now()
    }
  }
}

const doTrackerDeadAndSubscriptionsCheck = async () => {
  if (Date.now() - deadTrackerCooldown >= 60 * 1000 * 60 * 2) {
    let bikes = await fetch(process.env.ENDPOINT + 'maintenance/mapdata', {
      headers: {
        Authorization: 'Token ' + process.env.ESEL_TOKEN,
        Accept: 'application/json'
      }
    }).then(res => res.json())

    bikes = bikes.filter((b) => b.trackers.length != 0 && b.availability_status == 'available' && b.state == 'usable')

    bikes.forEach(async b => {
      if ((Date.now() - Date.parse(b.trackers[0].last_reported)) > 60 * 1000 * 60 * 24) { // 24h offline
        deadTrackerCooldown = Date.now()
        await sendMessage(process.env.CHAT_ID, `Das Bike mit der Nummer ${b.bike_number} ist online, aber hat seit über einen Tag kein Tracker Update mehr gesendet!`)
      }
    })
  }

  if (bikeSubscriptions.length !== 0) {
    const bikes = await fetch(process.env.ENDPOINT + 'maintenance/mapdata', {
      headers: {
        Authorization: 'Token ' + process.env.ESEL_TOKEN,
        Accept: 'application/json'
      }
    }).then(async res => res.json())

    for (const sub of bikeSubscriptions) {
      const bike = bikes.filter(e => e.bike_number == sub.nr)[0]
      const bikeSubscription = bikeSubscriptions.find(s => s.nr === sub.nr)

      if (bikeSubscription !== null) {
        if (bikeSubscription.lat !== bike.trackers[0].lat && bikeSubscription.lng !== bike.trackers[0].lng) {
          bikeSubscriptions = bikeSubscriptions.filter(s => s !== bikeSubscription)
          bikeSubscriptions.push({ nr: bike.bike_number, lat: bike.trackers[0].lat, lng: bike.trackers[0].lng })

          await sendMessage(process.env.CHAT_ID, `Neue Position von Bike ${sub.nr}:\n(${new Date(bike.trackers[0].last_reported).toLocaleString('de-DE', { timeZoneName: 'short' })})`)
          await bot.sendLocation(process.env.CHAT_ID, bike.trackers[0].lat, bike.trackers[0].lng)
        }
      }
    }
  }
}

bot.onText(/\/subscribe +(\d\d\d\d)(?: *$| .*$)/, async (msg, match) => {
  if (msg.chat.id == process.env.CHAT_ID) {
    if (bikeSubscriptions.filter(s => s.nr === match[1]).length !== 0) {
      await sendMessage(process.env.CHAT_ID, `Das Bike mit der Nummer ${match[1]} ist bereits in der Liste der Subscriptions!`, { reply_to_message_id: msg.message_id })
      return
    }

    const bikes = await fetch(process.env.ENDPOINT + 'maintenance/mapdata', {
      headers: {
        Authorization: 'Token ' + process.env.ESEL_TOKEN,
        Accept: 'application/json'
      }
    }).then(async res => res.json())

    const bike = bikes.filter(e => e.bike_number == match[1])[0]

    if (!bike) {
      const sentmsg = await sendMessage(
        process.env.CHAT_ID,
        `Bike with number ${match[1]} not found.`
      )

      await new Promise(resolve => setTimeout(resolve, 3000))

      bot.deleteMessage(
        process.env.CHAT_ID,
        sentmsg.message_id)

      bot.deleteMessage(
        process.env.CHAT_ID,
        msg.message_id)
    } else {
      bikeSubscriptions.push({ nr: match[1], lat: bike.trackers[0].lat, lng: bike.trackers[0].lng })

      await sendMessage(process.env.CHAT_ID, `Bike mit der Nummer ${match[1]} der Liste der Subscriptions hinzugefügt. Schreibe \`/unsubscribe ${match[1]}\` zum Beenden. Aktuelle Position:\n(${new Date(bike.trackers[0].last_reported).toLocaleString('de-DE', { timeZoneName: 'short' })})`, { reply_to_message_id: msg.message_id, parse_mode: 'Markdown' })
      await bot.sendLocation(process.env.CHAT_ID, bike.trackers[0].lat, bike.trackers[0].lng)
    }
  }
})

bot.onText(/\/unsubscribe +(\d\d\d\d)(?: *$| .*$)/, async (msg, match) => {
  if (bikeSubscriptions.find(s => s.nr === match[1]) === null) {
    await sendMessage(process.env.CHAT_ID, `Das Bike mit der Nummer ${match[1]} ist nicht in der Liste der Subscriptions!`, { reply_to_message_id: msg.message_id })
    return
  }

  bikeSubscriptions = bikeSubscriptions.filter(b => b.nr !== match[1])

  await sendMessage(process.env.CHAT_ID, `Bike mit der Nummer ${match[1]} aus der Liste der Subscriptions entfernt.`, { reply_to_message_id: msg.message_id })
})

const sendMessage = async (id, msg, args = {}) => {
  const splitMessage = msg.split('\n').map(l => `${l}\n`)
  const messages = []

  // check message max length
  if (msg.length > 4095) {
    let message = ''
    for (const line of splitMessage) {
      if (msg.includes('```')) { // consider markdown code messages
        if (message.length + 3 + line.length > 4095) {
          messages.push(message + '```')
          message = '```markdown\n' + line
        } else {
          message += line
        }
      } else {
        if (message.length + line.length > 4095) {
          messages.push(message)
          message = line
        } else {
          message += line
        }
      }
    }
    messages.push(message)
  } else {
    messages.push(msg)
  }

  try {
    let first
    for (const message of messages) {
      if (messages.indexOf(message) === 0) {
        first = await bot.sendMessage(id, message, args)
      } else {
        await bot.sendMessage(id, message, args)
      }
    }
    return first
  } catch (e) {
    console.error('Error while sending message', e)
    return 0
  }
}

bot.on('polling_error', (msg) => console.log(new Date(Date.now()).toLocaleString() + ': ' + msg))

cron.schedule('0 12 * * *', () => { doBikesCheck() }, { runOnInit: false, timezone: 'Europe/Berlin' })

doUpdate()
doAllTrackerOfflineCheck()
doTrackerDeadAndSubscriptionsCheck()
setInterval(doUpdate, process.env.POLLING_INTERVAL * 1000)
setInterval(doAllTrackerOfflineCheck, process.env.POLLING_INTERVAL * 1000)
setInterval(doTrackerDeadAndSubscriptionsCheck, process.env.POLLING_INTERVAL * 1000)
