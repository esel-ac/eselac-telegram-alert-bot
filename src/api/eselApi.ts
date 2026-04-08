import {
  BikeResponse,
  LockFromBikeNumberResponse,
  RentStartResponse,
  UnlockResponse,
} from '../types.js'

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
    console.error('Error while quering bikes:', response.statusText)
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
  console.error(
    'Error while fetching Lock from Bike number:',
    response.statusText,
  )
  throw new Error(response.statusText)
}

export const changeLockCode = async (
  endpoint: string,
  token: string,
  code: string,
  lockId: number,
): Promise<{ success: boolean }> => {
  const response: Response = await fetch(
    endpoint + 'lock/' + lockId + '/change_code',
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
  console.error('Error while changing Lock code:', response.statusText)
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
  console.error(
    'Error while starting rent',
    response.statusText,
    await response.text(),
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
  console.error('Error while unlocking bike', response.statusText)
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
  console.error('Error while finishing rent', response.statusText)
  throw new Error(response.statusText)
}

export const getBikeOrUndefined = async (
  bikeNumber: string,
): Promise<BikeResponse | undefined> => {
  const bikes: BikeResponse[] = await fetchBikes(
    process.env.ENDPOINT ?? '',
    process.env.ESEL_TOKEN ?? '',
  )
  return bikes.find((e) => e.bike_number === bikeNumber)
}
