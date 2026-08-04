import * as fsSync from 'fs'
import * as fs from 'fs/promises'
import { DateTime } from 'luxon'
import { logger } from './api/logger.js'
import { LiveLocation, State } from './types.js'

export class StateHandler {
  path: string
  initialData: State
  private updateQueue: Promise<void> = Promise.resolve()

  constructor() {
    this.path = './state'
    this.initialData = {
      liveLocation: null,
      subscriptions: [],
      rents: [],
      mutedBikes: [],
    }
  }

  private queueUpdate = (updater: (state: State) => State): Promise<void> => {
    this.updateQueue = this.updateQueue.then(async () => {
      const currentState = await this.getState()
      const newState = updater(currentState)
      await this.saveState(newState)
    })
    return this.updateQueue
  }

  private saveState = async (state: State): Promise<void> => {
    await fs.writeFile(this.path, JSON.stringify(state))
  }

  private createFile = async (): Promise<void> => {
    await this.saveState(this.initialData)
  }

  public getState = async (): Promise<State> => {
    try {
      fsSync.statSync(this.path)
    } catch {
      logger.info('State file not found. Creating a new initial state file.')
      await this.createFile()
      return this.initialData
    }

    const state: State = JSON.parse(
      (await fs.readFile(this.path)).toString(),
    ) as State

    if (
      state.liveLocation != null &&
      typeof state.liveLocation.time === 'string'
    ) {
      state.liveLocation.time = DateTime.fromISO(state.liveLocation.time)
    }

    return state
  }

  public stopLiveLocation = async (): Promise<void> => {
    await this.queueUpdate((currState) => ({
      ...currState,
      liveLocation: null,
    }))
  }

  public addSubscription = async (
    id: number,
    lat: number | null = null,
    lng: number | null = null,
  ): Promise<boolean> => {
    const currentState = await this.getState()
    if (currentState.subscriptions.some((sub) => sub.id === id)) {
      return false
    }

    if (lat != null && lng != null) {
      await this.queueUpdate((currState) => ({
        ...currState,
        subscriptions: currState.subscriptions.concat({ id, lat, lng }),
      }))
    }
    return true
  }

  public removeSubscription = async (id: number): Promise<boolean> => {
    const currentState = await this.getState()
    if (!currentState.subscriptions.some((sub) => sub.id === id)) {
      return false
    }

    await this.queueUpdate((currState) => ({
      ...currState,
      subscriptions: currState.subscriptions.filter((sub) => sub.id !== id),
    }))
    return true
  }

  public addRent = async (
    bikeNumber: string,
    finishUrl: string,
  ): Promise<void> => {
    await this.queueUpdate((currState) => {
      if (currState.rents.some((rent) => rent.bikeNumber === bikeNumber)) {
        return currState // Do nothing if rent already exists
      }
      return {
        ...currState,
        rents: currState.rents.concat({
          startedAt: DateTime.now().toISO(),
          bikeNumber,
          finishUrl: finishUrl,
        }),
      }
    })
  }

  public removeRent = async (bikeNumber: string): Promise<void> => {
    await this.queueUpdate((currState) => ({
      ...currState,
      rents: currState.rents.filter((rent) => rent.bikeNumber !== bikeNumber),
    }))
  }

  public rentExists = async (bikeNumber: string): Promise<boolean> => {
    const currState: State = await this.getState()

    return currState.rents.some((rent) => rent.bikeNumber === bikeNumber)
  }

  public getRentFinishUrl = async (bikeNumber: string): Promise<string> => {
    const currState: State = await this.getState()

    return (
      currState.rents.find((rent) => rent.bikeNumber === bikeNumber)
        ?.finishUrl ?? ''
    )
  }

  public updateSubscription = async (
    id: number,
    lat: number,
    lng: number,
  ): Promise<void> => {
    const currState: State = await this.getState()
    if (!currState.subscriptions.some((sub) => sub.id === id)) {
      return
    }

    await this.queueUpdate((state) => {
      const otherSubs = state.subscriptions.filter((sub) => sub.id !== id)
      return {
        ...state,
        subscriptions: [...otherSubs, { id, lat, lng }],
      }
    })
  }

  public getLiveLocation = async (): Promise<LiveLocation | null> => {
    const currState: State = await this.getState()

    return currState.liveLocation
  }

  public startLiveLocation = async (
    bikeNumber: string,
    msgID: number,
    lat: number,
    lng: number,
    time: DateTime,
  ): Promise<void> => {
    await this.queueUpdate((currState) => ({
      ...currState,
      liveLocation: {
        bikeNumber,
        msgIDs: { admin: msgID, community: null },
        lat,
        lng,
        time,
      },
    }))
  }

  // Only writes while the given bike is still the tracked one, so a late
  // update from a previous tracking run cannot overwrite the current one.
  public updateLiveLocation = async (
    bikeNumber: string,
    lat: number,
    lng: number,
    time: DateTime,
  ): Promise<void> => {
    await this.queueUpdate((currState) =>
      currState.liveLocation?.bikeNumber !== bikeNumber ?
        currState
      : {
          ...currState,
          liveLocation: { ...currState.liveLocation, lat, lng, time },
        },
    )
  }

  public setCommunityMessage = async (msgID: number | null): Promise<void> => {
    await this.queueUpdate((currState) =>
      currState.liveLocation == null ?
        currState
      : {
          ...currState,
          liveLocation: {
            ...currState.liveLocation,
            msgIDs: { ...currState.liveLocation.msgIDs, community: msgID },
          },
        },
    )
  }

  public muteBike = async (bikeNumber: string): Promise<void> => {
    await this.queueUpdate((currState) => ({
      ...currState,
      mutedBikes: [...new Set([...currState.mutedBikes, bikeNumber])],
    }))
  }

  public unmuteBike = async (bikeNumber: string): Promise<void> => {
    await this.queueUpdate((currState) => ({
      ...currState,
      mutedBikes: currState.mutedBikes.filter(
        (mutedBike) => mutedBike !== bikeNumber,
      ),
    }))
  }

  public isBikeMuted = async (bikeNumber: string): Promise<boolean> => {
    return (await this.getState()).mutedBikes.includes(bikeNumber)
  }
}

// Shared instance: separate instances have separate update queues and would
// clobber each other's writes to the state file.
export const stateHandler = new StateHandler()
