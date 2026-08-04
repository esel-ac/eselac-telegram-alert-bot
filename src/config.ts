import { configDotenv } from 'dotenv'
import { Settings } from 'luxon'
import { logger } from './api/logger.js'

configDotenv({ quiet: true })

Settings.defaultZone = 'Europe/Berlin'
Settings.defaultLocale = 'de-DE'

const requiredEnvVars = [
  'BOT_TOKEN',
  'ADMIN_CHAT_ID',
  'ADMIN_ANNOUNCEMENTS_CHANNEL_ID',
  'COMMUNITY_HUNT',
  'COMMUNITY_HUNT_CHAT_ID',
  'COMMUNITY_HUNT_THREAD_ID',
  'WIKI_TOKEN',
  'ENDPOINT',
  'BETA_ENDPOINT',
  'BETA_ENDPOINT_WEBHOOK_SECRET',
  'ESEL_TOKEN',
  'BIKE_INSPECTION_THRESHOLD_DAYS',
  'TRACKER_OFFLINE_THRESHOLD_MINUTES',
  'USERS_TO_MENTION',
  'INSPECTION_ALERT',
  'POLLING_INTERVAL',
]

const missingVariables = requiredEnvVars.filter(
  (envVar) => !process.env[envVar],
)

if (missingVariables.length > 0) {
  for (const variable of missingVariables) {
    logger.fatal(`Missing required environment variable: ${variable}`)
  }
  process.exit(1)
}

const env = (name: string): string => process.env[name] ?? ''

export const BOT_TOKEN = env('BOT_TOKEN')
export const ADMIN_CHAT_ID = env('ADMIN_CHAT_ID')
export const ADMIN_CHAT = Number(ADMIN_CHAT_ID)
export const ADMIN_ANNOUNCEMENTS_CHANNEL_ID = env(
  'ADMIN_ANNOUNCEMENTS_CHANNEL_ID',
)
export const COMMUNITY_HUNT_ENABLED = Number(env('COMMUNITY_HUNT')) === 1
export const COMMUNITY_HUNT_CHAT_ID = env('COMMUNITY_HUNT_CHAT_ID')
export const COMMUNITY_HUNT_THREAD_ID = Number(env('COMMUNITY_HUNT_THREAD_ID'))
export const WIKI_TOKEN = env('WIKI_TOKEN')
export const ENDPOINT = env('ENDPOINT')
export const BETA_ENDPOINT = env('BETA_ENDPOINT')
export const BETA_ENDPOINT_WEBHOOK_SECRET = env('BETA_ENDPOINT_WEBHOOK_SECRET')
export const ESEL_TOKEN = env('ESEL_TOKEN')
export const BIKE_INSPECTION_THRESHOLD_DAYS = Number(
  env('BIKE_INSPECTION_THRESHOLD_DAYS'),
)
export const TRACKER_OFFLINE_THRESHOLD_MINUTES = Number(
  env('TRACKER_OFFLINE_THRESHOLD_MINUTES'),
)
export const USERS_TO_MENTION = env('USERS_TO_MENTION')
export const INSPECTION_ALERT_ENABLED = Number(env('INSPECTION_ALERT')) === 1
export const POLLING_INTERVAL_MS = Number(env('POLLING_INTERVAL')) * 1000
