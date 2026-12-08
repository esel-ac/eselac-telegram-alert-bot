import { createHmac } from 'crypto'
import { DateTime } from 'luxon'
import { BASE_URL, WEBHOOK_SECRET } from '../config.js'
import { BikeResponse, ToDosResponse } from '../types.js'
import { request, requestJson } from './http.js'
import { logger } from './logger.js'

let bikeCache: { bikes: BikeResponse[]; timestamp: DateTime } | null = null
const CACHE_DURATION_SECONDS = 30

const constructSignature = (secret: string, payload: string): string =>
  `sha256=${createHmac('sha256', secret).update(payload).digest('hex')}`

const signedOptions = (
  method: string,
  path: string,
  body?: object,
): { method: string; headers: Record<string, string>; body?: object } => {
  const timestamp = DateTime.now().setZone('UTC').toSeconds()
  const signature = constructSignature(
    WEBHOOK_SECRET,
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

export const fetchBikes = async (): Promise<BikeResponse[]> => {
  const path = '/api/v1/admin/vehicle_status.json'

  return requestJson<BikeResponse[]>(
    BASE_URL + path,
    'querying bikes',
    signedOptions('GET', path),
  )
}

export const setBikeAttributes = async (
  bikeNumber: string,
  fromUser: string,
  attributes: object,
): Promise<boolean> => {
  const path = '/api/v1/admin/bike/set_attributes'
  const body = { attributes, bikeNumber, user: fromUser }

  try {
    await request(
      BASE_URL + path,
      'setting bike attributes',
      signedOptions('POST', path, body),
    )
  } catch (err) {
    logger.error({ err, bikeNumber }, 'Failed to set bike attributes')
    return false
  }

  return true
}

export const getBikeAttributesOrUndefined = async (
  bikeNumber: string,
): Promise<Record<string, unknown> | undefined> => {
  const path = '/api/v1/admin/bike/get_attributes'
  const body = { bikeNumber }

  try {
    return await requestJson<Record<string, unknown>>(
      BASE_URL + path,
      'getting bike attributes',
      signedOptions('POST', path, body),
    )
  } catch (err) {
    logger.error({ err, bikeNumber }, 'Failed to get bike attributes')
    return undefined
  }
}

export const getBikeOrUndefined = async (
  bikeNumber: string,
): Promise<BikeResponse | undefined> => {
  try {
    const now = DateTime.now()

    if (
      !bikeCache ||
      now.diff(bikeCache.timestamp, 'seconds').seconds > CACHE_DURATION_SECONDS
    ) {
      bikeCache = { bikes: await fetchBikes(), timestamp: now }
    }

    return bikeCache.bikes.find((bike) => bike.bikeNumber === bikeNumber)
  } catch (err) {
    logger.error({ err, bikeNumber }, 'Failed to get bike')
    return undefined
  }
}

export const getMapImage = async (
  bikeNumbers: string[],
): Promise<Blob | null> => {
  const path = '/api/v1/admin/map/get_overview'
  const body = { bikeNumbers }

  try {
    const response: Response = await fetch(BASE_URL + path, {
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
        `Error while retrieving admin map static image`,
      )
      throw new Error(response.statusText)
    }

    return await response.blob()
  } catch (err) {
    logger.error(
      { err, bikeNumbers },
      'Failed to retrieve Admin Map Static Image',
    )
    return null
  }
}

export const getToDos = async (): Promise<ToDosResponse[]> => {
  const path = '/api/v1/admin/todos/list'

  return requestJson<ToDosResponse[]>(
    BASE_URL + path,
    'querying toDos',
    signedOptions('GET', path),
  )
}

export const getUnlockCodeOrUndefined = async (
  bikeNumber: string,
): Promise<string | undefined> => {
  const path = '/api/v1/admin/lock/get_code'
  const body = { bikeNumber }

  try {
    return await request(
      BASE_URL + path,
      'getting unlock code',
      signedOptions('POST', path, body),
    )
  } catch (err) {
    logger.error({ err, bikeNumber }, 'Failed to get unlock code')
    return undefined
  }
}

export const setUnlockCode = async (
  bikeNumber: string,
  fromUser: string,
  code: string,
): Promise<boolean> => {
  const path = '/api/v1/admin/lock/set_code'
  const body = { code, bikeNumber, user: fromUser }

  try {
    await request(
      BASE_URL + path,
      'setting unlock code',
      signedOptions('POST', path, body),
    )
  } catch (err) {
    logger.error({ err, bikeNumber }, 'Failed to set unlock code')
    return false
  }

  return true
}

export const setAvailability = async (
  bikeNumber: string,
  fromUser: string,
  available: boolean,
): Promise<boolean> => {
  const prefix = available ? 'en' : 'dis'
  const path = `/api/v1/admin/bike/${prefix}able`
  const body = { bikeNumber, user: fromUser }

  try {
    await request(
      BASE_URL + path,
      `${prefix}abling bike`,
      signedOptions('POST', path, body),
    )
  } catch (err) {
    logger.error({ err, bikeNumber }, `Failed to ${prefix}able bike`)
    return false
  }

  return true
}

export const getBikePhotoOrUndefined = async (
  bikeNumber: string,
): Promise<Blob | undefined> => {
  const path = '/api/v1/admin/bike/get_photo'
  const body = { bikeNumber }

  try {
    const response: Response = await fetch(BASE_URL + path, {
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
        `Error while retrieving bike photo`,
      )
      throw new Error(response.statusText)
    }

    return await response.blob()
  } catch (err) {
    logger.error({ err, bikeNumber }, 'Failed to retrieve bike photo')
    return undefined
  }
}
