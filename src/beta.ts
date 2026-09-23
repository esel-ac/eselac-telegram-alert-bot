import { createHmac } from 'crypto'
import { DateTime } from 'luxon'
import { request, requestJson } from './api/http.js'
import { logger } from './api/logger.js'
import { BETA_ENDPOINT, BETA_ENDPOINT_WEBHOOK_SECRET } from './config.js'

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

interface ToDoItem {
  priority: 'HIGH' | 'MEDIUM' | 'LOW'
  description: string
  bikeNumber: string
}

export interface ToDosResponseBeta {
  bikeNumber: string
  toDos: ToDoItem[]
}

const constructSignature = (secret: string, payload: string): string =>
  `sha256=${createHmac('sha256', secret).update(payload).digest('hex')}`

const signedOptions = (
  method: string,
  path: string,
  body?: object,
): { method: string; headers: Record<string, string>; body?: object } => {
  const timestamp = DateTime.now().setZone('UTC').toSeconds()
  const signature = constructSignature(
    BETA_ENDPOINT_WEBHOOK_SECRET,
    `${timestamp}\n${method}\n${path}\n${body === undefined ? '' : JSON.stringify(body)}`,
  )

  return {
    method,
    headers: {
      'X-Hub-Signature-256': signature,
      'X-Hub-Timestamp': timestamp.toString(),
    },
    ...(body === undefined ? {} : { body }),
  }
}

export const fetchBikesBeta = async (): Promise<BikeResponseBeta[]> => {
  const path = '/api/v1/admin/vehicle_status.json'

  return requestJson<BikeResponseBeta[]>(
    BETA_ENDPOINT + path,
    'querying bikes (BETA)',
    signedOptions('GET', path),
  )
}

export const getBikeOrUndefinedBeta = async (
  bikeNumber: string,
): Promise<BikeResponseBeta | undefined> => {
  try {
    return (await fetchBikesBeta()).find(
      (bike) => bike.bikeNumber === bikeNumber,
    )
  } catch (err) {
    logger.error({ err, bikeNumber }, 'Failed to get bike (BETA)')
    return undefined
  }
}

export const setBikeAttributesBeta = async (
  bikeNumber: string,
  fromUser: string,
  attributes: object,
): Promise<boolean> => {
  const path = '/api/v1/admin/bike/set_attributes'
  const body = { attributes, bikeNumber, user: fromUser }

  try {
    await request(
      BETA_ENDPOINT + path,
      'setting bike attributes (BETA)',
      signedOptions('POST', path, body),
    )
  } catch (err) {
    logger.error({ err, bikeNumber }, 'Failed to set bike attributes (BETA)')
    return false
  }

  return true
}

export const getMapImage = async (
  bikeNumbers: string[],
): Promise<Buffer | null> => {
  const path = '/api/v1/admin/map/get_overview'
  const body = { bikeNumbers }

  try {
    const response: Response = await fetch(BETA_ENDPOINT + path, {
      ...signedOptions('POST', path, body),
      body: JSON.stringify(body),
    })

    if (!response.ok || response.status !== 200) {
      logger.error(
        {
          status: response.status,
          statusText: response.statusText,
          body: response.body,
        },
        `Error while retrieving admin map static image (BETA)`,
      )
      throw new Error(response.statusText)
    }

    const buffer = Buffer.from(await response.arrayBuffer())

    return buffer
  } catch (err) {
    logger.error(
      { err, bikeNumbers },
      'Failed to retrieve Admin Map Static Image (BETA)',
    )
    return null
  }
}

export const getToDosBeta = async (): Promise<ToDosResponseBeta[]> => {
  const path = '/api/v1/admin/todos/list'

  return requestJson<ToDosResponseBeta[]>(
    BETA_ENDPOINT + path,
    'querying toDos (BETA)',
    signedOptions('GET', path),
  )
}
