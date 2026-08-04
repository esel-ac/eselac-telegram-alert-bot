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
      'Request or parsing error while fetching bikes (BETA)',
    )
    throw err
  }
}

export const setBikeAttributesBeta = async (
  bikeNumber: string,
  fromUser: string,
  attributes: object,
): Promise<boolean> => {
  try {
    await setAttributesBeta(
      process.env.BETA_ENDPOINT ?? '',
      process.env.BETA_ENDPOINT_WEBHOOK_SECRET ?? '',
      bikeNumber,
      attributes,
      fromUser,
    )
  } catch (err) {
    logger.error({ err, bikeNumber }, 'Failed to set bike attributes (BETA)')
    return false
  }

  return true
}

const setAttributesBeta = async (
  endpoint: string,
  secret: string,
  bikeNumber: string,
  attributes: object,
  fromUser: string,
): Promise<void> => {
  try {
    const path = '/api/v1/admin/bike/set_attributes'
    const timestamp = DateTime.now().setZone('UTC').toSeconds()
    const body = { attributes, bikeNumber, user: fromUser }
    const signature = constructSignature(
      secret,
      `${timestamp}\nPOST\n${path}\n${JSON.stringify(body)}`,
    )

    const response: Response = await fetch(endpoint + path, {
      method: 'POST',
      headers: {
        'X-Hub-Signature-256': signature,
        'X-Hub-Timestamp': timestamp.toString(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })

    if (!response.ok) {
      logger.error(
        { status: response.status, statusText: response.statusText },
        'Error while setting bike attributes',
      )
      throw new Error(response.statusText)
    }
  } catch (err) {
    logger.error({ err }, 'Request error while setting bike attributes (BETA)')
    throw err
  }
}

const constructSignature = (secret: string, payload: string): string =>
  `sha256=${createHmac('sha256', secret).update(payload).digest('hex')}`
