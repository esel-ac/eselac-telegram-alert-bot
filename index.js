require("dotenv").config();
const Parser = require('rss-parser');
const TelegramBot = require('node-telegram-bot-api');

const parser = new Parser({
    headers: {
        'Authorization': 'Token ' + process.env.ESEL_TOKEN,
        'Accept': 'application/json'
    }
});

const bot = new TelegramBot(process.env.BOT_TOKEN, {polling: true});
let lastUpdate = new Date();

console.log(process.env.ENDPOINT);
const doUpdate = async () => {
    const feed = await parser.parseURL(process.env.ENDPOINT);
    const relevant_items = feed.items
    .filter(e => {
        return (e.content.indexOf('moved without Rent') >= 0
             || e.content.indexOf('geofence') >= 0)
             && new Date(e.isoDate) > lastUpdate;
    })
    relevant_items.map(e => e.content)
    .forEach(msg => {
        bot.sendMessage(process.env.CHAT_ID, msg)
        console.log("Sending msg to" + process.env.CHAT_ID)
    })
    console.log("Updated, lastUpdate was: "  + lastUpdate);
    lastUpdate = relevant_items
                 .map(e => new Date(e.isoDate))
                 .reduce((a, b) => {
                    return a < b ? b : a;
                 }, lastUpdate) // Give maximum or keep current last update
    console.log("New lastUpdate: "  + lastUpdate);
}
doUpdate()
setInterval(doUpdate, process.env.POLLING_INTERVAL * 1000)