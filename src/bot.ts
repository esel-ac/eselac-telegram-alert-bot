import dotenv from 'dotenv'
import * as cron from 'node-cron'
import TelegramBot from 'node-telegram-bot-api'
import Parser from 'rss-parser'
import { BikeResponse, DocumentListResponse, LockFromBikeNumberResponse } from './types.js'
import { changeLockCode, fetchBikes, fetchLock, fetchWikiDocument, fetchWikiDocumentList, getOption, setOption, updateWikiDocument } from './utils.js'

dotenv.config()

let intervalID: number | null
let locID: number | null
let currLoc: { lat: number, lng: number, time: string } = { lat: 0, lng: 0, time: '' }
let mentionCooldown = new Date(0)
let deadTrackerCooldown = new Date(0)
let bikeSubscriptions: { nr: string, lat: number, lng: number }[] = []

const parser = new Parser({
  headers: {
    Authorization: 'Token ' + process.env.ESEL_TOKEN,
    Accept: 'application/json'
  }
})

const bot = new TelegramBot(process.env.BOT_TOKEN ?? '', { polling: true })
let lastUpdate = new Date()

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

const sendLiveLocation = async (bikenr: number, start = false) => {
  const bikes: BikeResponse[] = await fetchBikes(process.env.ENDPOINT ?? '', process.env.ESEL_TOKEN ?? '')

  const bike = bikes.filter(e => Number(e.bike_number) === bikenr)[0]

  if (start) {
    const msg = bot.sendLocation(
      process.env.CHAT_ID ?? 0,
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
        message_id: locID ?? 0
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
  if (msg.chat.id === Number(process.env.CHAT_ID ?? '')) {
    if (intervalID) {
      sendMessage(
        process.env.CHAT_ID ?? '',
        'There is already one Live Location Tracking running. Telegram only allows one specific Live Location per user.'
      )
    } else if (match != null) {
      const bikes: BikeResponse[] = await fetchBikes(process.env.ENDPOINT ?? '', process.env.ESEL_TOKEN ?? '')

      const bike = bikes.filter(e => e.bike_number === match[0].split(' ')[1])[0]

      if (!bike) {
        sendMessage(
          process.env.CHAT_ID ?? '',
          `Bike with number ${match[0].split(' ')[1]} not found.`
        )
      } else {
        sendMessage(
          process.env.CHAT_ID ?? '',
          `Sending of live locations for bike ${match[0].split(' ')[1]} started. Send /stop to stop.`
        )

        await sendLiveLocation(Number(match[0].split(' ')[1]), true)
        intervalID = Number(setInterval(sendLiveLocation, 60 * 1000, Number(match[0].split(' ')[1])))
      }
    }
  }
})

bot.onText(/\/stop *.*/, (msg) => {
  if (msg.chat.id === Number(process.env.CHAT_ID)) {
    if (!intervalID) {
      sendMessage(process.env.CHAT_ID ?? '', 'There is no Live Location running.')
    } else {
      clearInterval(intervalID)
      intervalID = null
      bot.stopMessageLiveLocation({
        chat_id: process.env.CHAT_ID,
        message_id: locID ?? 0
      })
      locID = null
      currLoc = { lat: 0, lng: 0, time: '' }
      sendMessage(process.env.CHAT_ID ?? '', 'Live Location stopped.')
    }
  }
})

bot.onText(/\/ping *.*/, async (msg) => {
  if (msg.chat.id === Number(process.env.CHAT_ID)) {
    await sendMessage(process.env.CHAT_ID ?? '', 'I am active in this chat.', {
      reply_to_message_id: msg.message_id
    })

    if (currLoc.lat !== 0 && currLoc.lng !== 0 && currLoc.time !== '') {
      await sendMessage(
        process.env.CHAT_ID ?? '',
        `The last location of this Live Location was at (${currLoc.lat}, ${currLoc.lng}) at ${currLoc.time}.`,
        { reply_to_message_id: locID }
      )
    }
  }
})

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

const handleAPIEvent = async (event: string, chatId: string = process.env.CHAT_ID ?? '', msg: TelegramBot.Message) => {
  const match = msg.text?.split(' ')

  if (match !== undefined) {
    switch (event) {
      case 'changeLockCode': {
        const bikes: BikeResponse[] = await fetchBikes(process.env.ENDPOINT ?? '', process.env.ESEL_TOKEN ?? '')

        const bike = bikes.filter(e => e.bike_number === match[1])[0]

        if (!bike) {
          const sentmsg: TelegramBot.Message | null = (await sendMessage(
            chatId,
          `Bike with number ${match[1]} not found.`
          ))[0]

          if (sentmsg != null) {
            await new Promise(resolve => setTimeout(resolve, 3000))

            bot.deleteMessage(
              chatId,
              sentmsg.message_id)

            bot.deleteMessage(
              chatId,
              msg.message_id)
          }
        } else {
          const lockResponse = await fetchLock(process.env.ENDPOINT ?? '', process.env.ESEL_TOKEN ?? '', bike.bike_number)

          let sentmsg: TelegramBot.Message | null

          if (lockResponse.success && lockResponse.data != null) {
            const lockId = lockResponse.data.lock.pk

            const changeResponse: { success: boolean } = await changeLockCode(process.env.ENDPOINT ?? '', process.env.ESEL_TOKEN ?? '', match[2], lockId)

            if (changeResponse.success) {
              let from: string = ''

              if ((await bot.getChat(chatId)).type === 'channel') {
                from = msg.author_signature ?? ''
              } else {
                if (msg.from !== undefined) {
                  from = msg.from.first_name
                }
              }

              sentmsg = (await sendMessage(chatId, 'Unlock code for the lock of Bike ' + bike.bike_number + ' successfully updated by ' + from + '.'))[0]
            } else {
              sentmsg = (await sendMessage(chatId, 'There was an error while trying to update the unlock code for the lock of bike ' + bike.bike_number + '.'))[0]
            }
          } else {
            sentmsg = (await sendMessage(chatId, 'There was an error while trying to fetch the lock of bike ' + bike.bike_number + '.'))[0]
          }

          await new Promise(resolve => setTimeout(resolve, 3000))

          if ((await bot.getChat(chatId)).type !== 'channel') {
            bot.deleteMessage(
              chatId,
              msg.message_id)

            if (sentmsg != null) {
              bot.deleteMessage(
                chatId,
                sentmsg.message_id)

              if (sentmsg.text !== undefined) {
                sendMessage(
                  process.env.CHANNEL_ID ?? '',
                  sentmsg.text)
              }
            }
            return
          }

          bot.deleteMessage(
            chatId,
            msg.message_id)
        }
      }
        break
      case 'getLockCode': {
        const bikes: BikeResponse[] = await fetchBikes(process.env.ENDPOINT ?? '', process.env.ESEL_TOKEN ?? '')

        const bike = bikes.filter(e => e.bike_number === match[1])[0]

        if (!bike) {
          const sentmsg = (await sendMessage(
            chatId,
          `Bike with number ${match[1]} not found.`
          ))[0]

          await new Promise(resolve => setTimeout(resolve, 3000))

          if (sentmsg != null) {
            bot.deleteMessage(
              chatId,
              sentmsg.message_id)
          }

          bot.deleteMessage(
            chatId,
            msg.message_id)
        } else {
          const lockResponse: LockFromBikeNumberResponse = await fetchLock(process.env.ENDPOINT ?? '', process.env.ESEL_TOKEN ?? '', bike.bike_number)

          let sentmsg: TelegramBot.Message | null

          if (lockResponse.success && lockResponse.data != null) {
            sentmsg = (await sendMessage(chatId, 'The code of bike ' + bike.bike_number + ' is ' + lockResponse.data.lock.unlock_key + '.'))[0]
          } else {
            sentmsg = (await sendMessage(chatId, 'There was an error while trying to fetch the lock of bike ' + bike.bike_number + '.'))[0]
          }

          await new Promise(resolve => setTimeout(resolve, 3000))

          bot.deleteMessage(
            chatId,
            msg.message_id)

          if (sentmsg != null) {
            bot.deleteMessage(
              chatId,
              sentmsg.message_id)
          }
        }
      }
        break
      default:
        break
    }
  }
}

const handleBikeEvent = async (event: string = 'inspection', chatId: TelegramBot.ChatId = process.env.CHAT_ID ?? '', msg: TelegramBot.Message) => {
  const match = msg.text?.split(' ')

  if (match != null) {
    if ((event === 'inspection' || event === 'repair')) {
      let found = 0
      for (const m of match) {
        if (match.indexOf(m) < 2 || m === '') {
          continue
        } else {
          found = match.indexOf(m)
          break
        }
      }
      const dateRegex = /^(0?[1-9]|[12][0-9]|3[01])[-.](0?[1-9]|1[012])[-.](19|20)?\d\d$/
      if (found !== 0 && !dateRegex.test(match[found])) {
        const sentmsg: TelegramBot.Message | null = (await sendMessage(chatId, 'The provided Date ' + match[2] + ' is not in a valid Date format. Please conform to dd.MM.yyyy.'))[0]

        await new Promise(resolve => setTimeout(resolve, 3000))

        if (sentmsg != null) {
          bot.deleteMessage(
            chatId,
            sentmsg.message_id)
        }

        bot.deleteMessage(
          chatId,
          msg.message_id)
        return
      }
    }

    const bikes = await fetchBikes(process.env.ENDPOINT ?? '', process.env.ESEL_TOKEN ?? '')

    const bike = bikes.filter(e => e.bike_number === match[1])[0]

    if (!bike) {
      const sentmsg: TelegramBot.Message | null = (await sendMessage(
        chatId,
      `Bike with number ${match[1]} not found.`
      ))[0]

      await new Promise(resolve => setTimeout(resolve, 3000))

      if (sentmsg != null) {
        bot.deleteMessage(
          chatId,
          sentmsg.message_id)
      }

      bot.deleteMessage(
        chatId,
        msg.message_id)
    } else if (!bike.wiki_link) {
      const sentmsg: TelegramBot.Message | null = (await sendMessage(
        chatId,
      `Bike with number ${match[1]} has no wiki link provided in the Backend.`
      ))[0]

      await new Promise(resolve => setTimeout(resolve, 3000))

      if (sentmsg != null) {
        bot.deleteMessage(
          chatId,
          sentmsg.message_id)
      }

      bot.deleteMessage(
        chatId,
        msg.message_id)
    } else {
      const baseurl = bike.wiki_link.split('//')[1].split('/')[0]

      const bikeDocs: DocumentListResponse = await fetchWikiDocumentList(baseurl, process.env.WIKI_TOKEN ?? '')

      const relevantBikeDoc = bikeDocs.data?.find(b => b.title.includes(bike.bike_number))

      if (relevantBikeDoc !== undefined) {
        const relevantBikeDocId = relevantBikeDoc.id
        const relevantBikeDocText = relevantBikeDoc.text

        let newValue
        if (event === 'inspection' || event === 'repair') {
          let found = 0
          for (const m of match) {
            if (match.indexOf(m) < 2 || m === '') {
              continue
            } else {
              found = match.indexOf(m)
              break
            }
          }
          newValue = found !== 0 ? match[found] : new Date().toLocaleDateString('de-DE')
        } else {
          newValue = match[2]
        }

        const replaceText = setOption(event, relevantBikeDocText, newValue)

        const response = await updateWikiDocument(baseurl, process.env.WIKI_TOKEN ?? '', relevantBikeDocId, replaceText)

        let sentmsg: TelegramBot.Message | null

        if (response.data != null) {
          let from: string = ''

          if ((await bot.getChat(chatId)).type === 'channel') {
            from = msg.author_signature ?? ''
          } else {
            if (msg.from !== undefined) {
              from = msg.from.first_name
            }
          }
          if (event === 'inspection' || event === 'repair') {
            sentmsg = (await sendMessage(chatId, 'Last ' + event.replace(event.charAt(0), event.charAt(0).toLocaleUpperCase()) + ' for Bike ' + bike.bike_number + ' successfully updated to ' + newValue + ' by ' + from + '.'))[0]
          } else {
            sentmsg = (await sendMessage(chatId, 'Option ' + event.replace(event.charAt(0), event.charAt(0).toLocaleUpperCase()) + ' for bike ' + bike.bike_number + ' successfully updated to ' + newValue + ' by ' + from + '.'))[0]
          }
        } else {
          sentmsg = (await sendMessage(chatId, 'There was an error while trying to update Bike ' + bike.bike_number + '.'))[0]
        }

        await new Promise(resolve => setTimeout(resolve, 3000))

        if ((await bot.getChat(chatId)).type !== 'channel') {
          bot.deleteMessage(
            chatId,
            msg.message_id)

          if (sentmsg != null) {
            bot.deleteMessage(
              chatId,
              sentmsg.message_id)

            if (sentmsg.text !== undefined) {
              sendMessage(
                process.env.CHANNEL_ID ?? '',
                sentmsg.text)
            }
          }
          return
        }

        bot.deleteMessage(
          chatId,
          msg.message_id)
      }
    }
  }
}

bot.on('channel_post', async (msg) => {
  if (msg.chat.id === Number(process.env.CHANNEL_ID) && msg.text !== undefined) {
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
        const sentmsg: TelegramBot.Message | null = (await sendMessage(
          process.env.CHANNEL_ID ?? '',
          'You need to provide a bike ID.'
        ))[0]

        await new Promise(resolve => setTimeout(resolve, 3000))

        if (sentmsg != null) {
          bot.deleteMessage(
            process.env.CHANNEL_ID ?? '',
            sentmsg.message_id)
        }

        bot.deleteMessage(
          process.env.CHANNEL_ID ?? '',
          msg.message_id)
      }
        break
      case (/\/change_code( .*$|$)/).test(msg.text): {
        const sentmsg: TelegramBot.Message | null = (await sendMessage(
          process.env.CHANNEL_ID ?? '',
          'You need to provide a bike ID and a new lock code with at least 4 digits.'
        ))[0]

        await new Promise(resolve => setTimeout(resolve, 3000))

        if (sentmsg != null) {
          bot.deleteMessage(
            process.env.CHANNEL_ID ?? '',
            sentmsg.message_id)
        }

        bot.deleteMessage(
          process.env.CHANNEL_ID ?? '',
          msg.message_id)
      }
        break

      default:
        break
    }
  }
}
)

bot.onText(/\/repaired \d\d\d\d( *$| .*$)/, async (msg) => {
  if (msg.chat.id === Number(process.env.CHAT_ID)) {
    await handleBikeEvent('repair', process.env.CHAT_ID, msg)
  }
})

bot.onText(/\/inspected \d\d\d\d( *$| .*$)/, async (msg) => {
  if (msg.chat.id === Number(process.env.CHAT_ID)) {
    await handleBikeEvent('inspection', process.env.CHAT_ID, msg)
  }
})

bot.onText(/(\/repaired( *$| (?!\d\d\d\d( *$| .*$)))|\/inspected( *$| (?!\d\d\d\d( *$| .*$)))|\/follow_bike( *$| (?!\d\d\d\d *$))|\/get_code( *$| (?!\d\d\d\d( *$| .*$)))|\/subscribe( *$| (?!\d\d\d\d *$))|\/unsubscribe( *$| (?!\d\d\d\d *$)))/, async (msg) => {
  if (msg.chat.id === Number(process.env.CHAT_ID)) {
    const sentmsg: TelegramBot.Message | null = (await sendMessage(process.env.CHAT_ID ?? '', 'You need to provide a Bike ID.'))[0]

    await new Promise(resolve => setTimeout(resolve, 3000))

    if (sentmsg != null) { await bot.deleteMessage(process.env.CHAT_ID ?? '', sentmsg.message_id) }
    await bot.deleteMessage(process.env.CHAT_ID ?? '', msg.message_id)
  }
})

bot.onText(/\/change_code( *$|(?! \d\d\d\d +\d{4,}( *$| .*$)))/, async (msg) => {
  if (msg.chat.id === Number(process.env.CHAT_ID)) {
    const sentmsg: TelegramBot.Message | null = (await sendMessage(
      process.env.CHAT_ID ?? '',
      'You need to provide a bike ID and a new lock code with at least 4 digits.'
    ))[0]

    await new Promise(resolve => setTimeout(resolve, 3000))

    if (sentmsg != null) {
      bot.deleteMessage(
        process.env.CHAT_ID ?? '',
        sentmsg.message_id)
    }

    bot.deleteMessage(
      process.env.CHAT_ID ?? '',
      msg.message_id)
  }
})

bot.onText(/\/change_code +\d\d\d\d +\d{4,}/, async (msg) => {
  if (msg.chat.id === Number(process.env.CHAT_ID)) {
    await handleAPIEvent('changeLockCode', process.env.CHAT_ID, msg)
  }
})

bot.onText(/\/get_code +\d\d\d\d( *$| .*$)/, async (msg) => {
  if (msg.chat.id === Number(process.env.CHAT_ID)) {
    await handleAPIEvent('getLockCode', process.env.CHAT_ID, msg)
  }
})

bot.onText(/\/get_todos */, async (msg) => { // only in Chat, not Channel
  if (msg.chat.id === Number(process.env.CHAT_ID)) {
    const allDocs: DocumentListResponse = await fetchWikiDocumentList('wiki.esel.ac', process.env.WIKI_TOKEN ?? '')

    const toDoDocument = allDocs.data?.filter(d => d.title.toLowerCase().includes('todos'))[0]

    if (toDoDocument !== undefined) {
      sendMessage(process.env.CHAT_ID ?? '',
        '```markdown\n' +
      toDoDocument.text.replace(/\[(.+)\]\(.*?\)/g, '$1') + '```'
        , { reply_to_message_id: msg.message_id, parse_mode: 'MarkdownV2' })
    }
  }
})

const doAllTrackerOfflineCheck = async () => {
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

const doTrackerDeadAndSubscriptionsCheck = async () => {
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

  if (bikeSubscriptions.length !== 0) {
    const bikes: BikeResponse[] = await fetchBikes(process.env.ENDPOINT ?? '', process.env.ESEL_TOKEN ?? '')

    for (const sub of bikeSubscriptions) {
      const bike = bikes.filter(e => e.bike_number === sub.nr)[0]
      const bikeSubscription = bikeSubscriptions.find(s => s.nr === sub.nr)

      if (bikeSubscription !== undefined) {
        if (bikeSubscription.lat !== bike.trackers[0].lat && bikeSubscription.lng !== bike.trackers[0].lng) {
          bikeSubscriptions = bikeSubscriptions.filter(s => s !== bikeSubscription)
          bikeSubscriptions.push({ nr: bike.bike_number, lat: bike.trackers[0].lat, lng: bike.trackers[0].lng })

          await sendMessage(process.env.CHAT_ID ?? '', `Neue Position von Bike ${sub.nr}:\n(${new Date(bike.trackers[0].last_reported).toLocaleString('de-DE', { timeZoneName: 'short' })})`)
          await bot.sendLocation(process.env.CHAT_ID ?? '', bike.trackers[0].lat, bike.trackers[0].lng)
        }
      }
    }
  }
}

bot.onText(/\/subscribe +(\d\d\d\d)(?: *$| .*$)/, async (msg, match) => {
  if (msg.chat.id === Number(process.env.CHAT_ID) && match != null) {
    if (bikeSubscriptions.filter(s => s.nr === match[1]).length !== 0) {
      await sendMessage(process.env.CHAT_ID ?? '', `Das Bike mit der Nummer ${match[1]} ist bereits in der Liste der Subscriptions!`, { reply_to_message_id: msg.message_id })
      return
    }

    const bikes: BikeResponse[] = await fetchBikes(process.env.ENDPOINT ?? '', process.env.ESEL_TOKEN ?? '')

    const bike = bikes.filter(e => e.bike_number === match[1])[0]

    if (!bike) {
      const sentmsg: TelegramBot.Message | null = (await sendMessage(
        process.env.CHAT_ID ?? '',
        `Bike with number ${match[1]} not found.`
      ))[0]

      await new Promise(resolve => setTimeout(resolve, 3000))

      if (sentmsg != null) {
        bot.deleteMessage(
          process.env.CHAT_ID ?? '',
          sentmsg.message_id)
      }

      bot.deleteMessage(
        process.env.CHAT_ID ?? '',
        msg.message_id)
    } else {
      bikeSubscriptions.push({ nr: match[1], lat: bike.trackers[0].lat, lng: bike.trackers[0].lng })

      await sendMessage(process.env.CHAT_ID ?? '', `Bike mit der Nummer ${match[1]} der Liste der Subscriptions hinzugefügt. Schreibe \`/unsubscribe ${match[1]}\` zum Beenden. Aktuelle Position:\n(${new Date(bike.trackers[0].last_reported).toLocaleString('de-DE', { timeZoneName: 'short' })})`, { reply_to_message_id: msg.message_id, parse_mode: 'Markdown' })
      await bot.sendLocation(process.env.CHAT_ID ?? '', bike.trackers[0].lat, bike.trackers[0].lng)
    }
  }
})

bot.onText(/\/unsubscribe +(\d\d\d\d)(?: *$| .*$)/, async (msg, match) => {
  if (match != null) {
    if (bikeSubscriptions.find(s => s.nr === match[1]) === null) {
      await sendMessage(process.env.CHAT_ID ?? '', `Das Bike mit der Nummer ${match[1]} ist nicht in der Liste der Subscriptions!`, { reply_to_message_id: msg.message_id })
      return
    }

    bikeSubscriptions = bikeSubscriptions.filter(b => b.nr !== match[1])

    await sendMessage(process.env.CHAT_ID ?? '', `Bike mit der Nummer ${match[1]} aus der Liste der Subscriptions entfernt.`, { reply_to_message_id: msg.message_id })
  }
})

const sendMessage = async (id: TelegramBot.ChatId, msg: string, args: Record<string, unknown> = {}): Promise<Array<TelegramBot.Message | null>> => {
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
    let first: TelegramBot.Message | null = null
    for (const message of messages) {
      if (messages.indexOf(message) === 0) {
        first = await bot.sendMessage(id, message, args)
      } else {
        await bot.sendMessage(id, message, args)
      }
    }
    return [first]
  } catch (e) {
    console.error('Error while sending message', e)
    return [null]
  }
}

bot.on('polling_error', (msg) => console.log(new Date(Date.now()).toLocaleString() + ': ' + msg))

cron.schedule('0 12 * * *', () => { doBikesCheck() }, { runOnInit: false, timezone: 'Europe/Berlin' })

doUpdate()
doAllTrackerOfflineCheck()
doTrackerDeadAndSubscriptionsCheck()
setInterval(doUpdate, Number(process.env.POLLING_INTERVAL) * 1000)
setInterval(doAllTrackerOfflineCheck, Number(process.env.POLLING_INTERVAL) * 1000)
setInterval(doTrackerDeadAndSubscriptionsCheck, Number(process.env.POLLING_INTERVAL) * 1000)
