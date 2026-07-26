import { createHmac } from 'crypto'
import { DateTime } from 'luxon'
import { logger } from './api/logger.js'

interface TrackerResponseBeta {
  name: string
  macAddress: string
  rawLocation?: {
    lat: number
    lng: number
    recordedAt: string
  }
}

interface LockResponseBeta {
  id: number
  unlockCode: string
  lockType: 'COMBINATION'
}

export interface BikeResponseBeta {
  bikeNumber: string
  available: boolean
  vanityName: string | null
  uuid: string | null
  tracker: TrackerResponseBeta
  lock: LockResponseBeta
}

export const getBikeOrUndefinedBeta = async (
  bikeNumber: string,
): Promise<BikeResponseBeta | undefined> => {
  try {
    const bikes = await fetchBikesBeta(
      process.env.BETA_ENDPOINT ?? '',
      process.env.BETA_ENDPOINT_WEBHOOK_SECRET ?? '',
    )

    return bikes.find((bike) => bike.bikeNumber === bikeNumber)
  } catch (err) {
    logger.error({ err, bikeNumber }, 'Failed to get bike (BETA)')
    return undefined
  }
}

export const fetchBikesBeta = async (
  endpoint: string,
  secret: string,
): Promise<BikeResponseBeta[]> => {
  try {
    const path = '/api/v1/admin/vehicle_status.json'
    const timestamp = DateTime.now().setZone('UTC').toSeconds()
    const signature = constructSignature(secret, `${timestamp}\nGET\n${path}\n`)

    const response: Response = await fetch(endpoint + path, {
      headers: {
        'X-Hub-Signature-256': signature,
        'X-Hub-Timestamp': timestamp.toString(),
        Accept: 'application/json',
      },
    })

    if (response.ok && response.status === 200) {
      return (await response.json()) as BikeResponseBeta[]
    } else {
      logger.error(
        { statusText: response.statusText },
        'Error while querying bikes',
      )
      throw new Error(response.statusText)
    }
  } catch (err) {
    logger.error(
      { err },
      'Network or parsing error while fetching bikes (BETA)',
    )
    throw err
  }
}

const constructSignature = (secret: string, payload: string): string =>
  `sha256=${createHmac('sha256', secret).update(payload).digest('hex')}`
