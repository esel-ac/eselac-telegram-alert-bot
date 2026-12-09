import { configDotenv } from 'dotenv'
import { Settings } from 'luxon'
import { logger } from './logger.js'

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
  'BASE_URL',
  'WEBHOOK_SECRET',
  'BIKE_INSPECTION_THRESHOLD_DAYS',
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
export const ADMIN_CHAT_ID = Number(env('ADMIN_CHAT_ID'))
export const ADMIN_ANNOUNCEMENTS_CHANNEL_ID = Number(
  env('ADMIN_ANNOUNCEMENTS_CHANNEL_ID'),
)
export const COMMUNITY_HUNT_ENABLED = Number(env('COMMUNITY_HUNT')) === 1
export const COMMUNITY_HUNT_CHAT_ID = env('COMMUNITY_HUNT_CHAT_ID')
export const COMMUNITY_HUNT_THREAD_ID = Number(env('COMMUNITY_HUNT_THREAD_ID'))
export const BASE_URL = env('BASE_URL')
export const WEBHOOK_SECRET = env('WEBHOOK_SECRET')
export const BIKE_INSPECTION_THRESHOLD_DAYS = Number(
  env('BIKE_INSPECTION_THRESHOLD_DAYS'),
)
export const INSPECTION_ALERT_ENABLED = Number(env('INSPECTION_ALERT')) === 1
export const POLLING_INTERVAL_MS = Number(env('POLLING_INTERVAL')) * 1000
export const STATE_FILE = process.env.STATE_FILE ?? './state'
