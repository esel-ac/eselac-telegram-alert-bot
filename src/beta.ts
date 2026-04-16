import { createHmac } from 'crypto'
import { logger } from './api/logger.js'

interface TrackerResponseBeta {
  name: string
  macAddress: string
  rawLocation: {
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
    const signature = createHmac('sha256', secret).update('').digest('hex')
    const response: Response = await fetch(
      endpoint + '/api/v1/admin/vehicle_status.json',
      {
        headers: {
          'X-Hub-Signature-256': 'sha256=' + signature,
          Accept: 'application/json',
        },
      },
    )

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
