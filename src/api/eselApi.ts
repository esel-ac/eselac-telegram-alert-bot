import { DateTime } from 'luxon'
import {
  BikeResponse,
  LockFromBikeNumberResponse,
  RentStartResponse,
  UnlockResponse,
} from '../types.js'
import { logger } from './logger.js'

let bikeCache: { bikes: BikeResponse[]; timestamp: DateTime } | null = null
const CACHE_DURATION_SECONDS = 30

export const fetchBikes = async (
  endpoint: string,
  token: string,
): Promise<BikeResponse[]> => {
  const response: Response = await fetch(endpoint + 'maintenance/mapdata', {
    headers: {
      Authorization: 'Token ' + token,
      Accept: 'application/json',
    },
  })

  if (response.ok && response.status === 200) {
    return (await response.json()) as BikeResponse[]
  } else {
    logger.error(
      { statusText: response.statusText },
      'Error while querying bikes',
    )
    throw new Error(response.statusText)
  }
}

export const fetchLock = async (
  endpoint: string,
  token: string,
  bikeNr: string,
): Promise<LockFromBikeNumberResponse> => {
  const response: Response = await fetch(
    endpoint + 'lock/get_lock_from_bike_number',
    {
      method: 'POST',
      headers: {
        Authorization: 'Token ' + token,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ bike_number: bikeNr }),
    },
  )
  if (response.ok && response.status === 200)
    return (await response.json()) as LockFromBikeNumberResponse
  logger.error(
    { statusText: response.statusText },
    'Error while fetching Lock from Bike number',
  )
  throw new Error(response.statusText)
}

export const changeLockCode = async (
  endpoint: string,
  token: string,
  code: string,
  lockID: number,
): Promise<{ success: boolean }> => {
  const response: Response = await fetch(
    endpoint + 'lock/' + lockID + '/change_code',
    {
      method: 'POST',
      headers: {
        Authorization: 'Token ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ code }),
    },
  )
  if (response.ok && response.status === 200)
    return (await response.json()) as { success: boolean }
  logger.error(
    { statusText: response.statusText },
    'Error while changing Lock code',
  )
  throw new Error(response.statusText)
}

export const startRent = async (
  endpoint: string,
  token: string,
  bikeNumber: string,
): Promise<RentStartResponse | null> => {
  const response: Response = await fetch(endpoint + 'rent_admin', {
    method: 'POST',
    headers: {
      Authorization: 'Token ' + token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ bike: bikeNumber }),
  })
  if (response.ok && response.status === 201)
    return (await response.json()) as RentStartResponse
  logger.error(
    { statusText: response.statusText, body: await response.text() },
    'Error while starting rent',
  )
  throw new Error(response.statusText)
}

export const unlock = async (
  unlockUrl: string,
  token: string,
): Promise<UnlockResponse | null> => {
  const response: Response = await fetch(unlockUrl, {
    method: 'POST',
    headers: {
      Authorization: 'Token ' + token,
      'Content-Type': 'application/json',
    },
  })
  if (response.ok && response.status === 200)
    return (await response.json()) as UnlockResponse
  logger.error(
    { statusText: response.statusText },
    'Error while unlocking bike',
  )
  throw new Error(response.statusText)
}

export const finishRent = async (
  finishUrl: string,
  token: string,
): Promise<{ success: boolean } | null> => {
  const response: Response = await fetch(finishUrl, {
    method: 'POST',
    headers: {
      Authorization: 'Token ' + token,
      'Content-Type': 'application/json',
    },
  })
  if (response.ok && response.status === 200)
    return (await response.json()) as { success: boolean }
  logger.error(
    { statusText: response.statusText },
    'Error while finishing rent',
  )
  throw new Error(response.statusText)
}

export const getBikeOrUndefined = async (
  bikeNumber: string,
): Promise<BikeResponse | undefined> => {
  const now = DateTime.now()

  if (
    !bikeCache ||
    now.diff(bikeCache.timestamp, 'seconds').seconds > CACHE_DURATION_SECONDS
  ) {
    const bikes = await fetchBikes(
      process.env.ENDPOINT ?? '',
      process.env.ESEL_TOKEN ?? '',
    )
    bikeCache = { bikes, timestamp: now }
  }

  return bikeCache.bikes.find((bike) => bike.bike_number === bikeNumber)
}
