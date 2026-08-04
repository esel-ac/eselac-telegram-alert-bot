import { DateTime } from 'luxon'
import { ENDPOINT, ESEL_TOKEN } from '../config.js'
import {
  BikeResponse,
  LockFromBikeNumberResponse,
  RentStartResponse,
  SuccessResponse,
  UnlockResponse,
} from '../types.js'
import { logger } from './logger.js'
import { requestJson } from './http.js'

let bikeCache: { bikes: BikeResponse[]; timestamp: DateTime } | null = null
const CACHE_DURATION_SECONDS = 30

const eselRequest = async <T>(
  url: string,
  description: string,
  options: { method?: string; body?: object; expectedStatus?: number } = {},
): Promise<T> =>
  requestJson<T>(url, description, {
    method: options.body === undefined ? 'GET' : 'POST',
    headers: { Authorization: 'Token ' + ESEL_TOKEN },
    ...options,
  })

export const fetchBikes = async (): Promise<BikeResponse[]> =>
  eselRequest<BikeResponse[]>(
    ENDPOINT + 'maintenance/mapdata',
    'querying bikes',
  )

export const fetchLock = async (
  bikeNr: string,
): Promise<LockFromBikeNumberResponse> =>
  eselRequest<LockFromBikeNumberResponse>(
    ENDPOINT + 'lock/get_lock_from_bike_number',
    'fetching Lock from Bike number',
    { body: { bike_number: bikeNr } },
  )

export const changeLockCode = async (
  code: string,
  lockID: number,
): Promise<SuccessResponse> =>
  eselRequest<SuccessResponse>(
    ENDPOINT + 'lock/' + lockID + '/change_code',
    'changing Lock code',
    { body: { code } },
  )

export const startRent = async (
  bikeNumber: string,
): Promise<RentStartResponse | null> =>
  eselRequest<RentStartResponse>(ENDPOINT + 'rent_admin', 'starting rent', {
    body: { bike: bikeNumber },
    expectedStatus: 201,
  })

export const unlock = async (
  unlockUrl: string,
): Promise<UnlockResponse | null> =>
  eselRequest<UnlockResponse>(unlockUrl, 'unlocking bike', { method: 'POST' })

export const finishRent = async (
  finishUrl: string,
): Promise<SuccessResponse | null> =>
  eselRequest<SuccessResponse>(finishUrl, 'finishing rent', { method: 'POST' })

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

    return bikeCache.bikes.find((bike) => bike.bike_number === bikeNumber)
  } catch (err) {
    logger.error({ err, bikeNumber }, 'Failed to get bike')
    return undefined
  }
}
