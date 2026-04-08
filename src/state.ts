import * as fsSync from 'fs'
import * as fs from 'fs/promises'
import { DateTime } from 'luxon'
import { logger } from './api/logger.js'
import { BikeSubscription, LiveLocation, State } from './types.js'

export class StateHandler {
  path: string
  initialData: State

  constructor() {
    this.path = './state'
    this.initialData = {
      liveLocation: null,
      subscriptions: [],
      rents: [],
    }
  }

  private saveState = async (state: State): Promise<void> => {
    await fs.writeFile(this.path, JSON.stringify(state))
  }

  private createFile = async (): Promise<void> => {
    await this.saveState(this.initialData)
  }

  private changeSubscriptions = async (
    type: 'subscribe' | 'unsubscribe',
    id: number,
    lat: number | null = null,
    lng: number | null = null,
  ): Promise<boolean> => {
    const currState: State = await this.getState()

    switch (type) {
      case 'subscribe':
        if (currState.subscriptions.some((sub) => sub.id === id)) {
          return false
        } else {
          if (lat != null && lng != null) {
            await this.saveState({
              ...currState,
              subscriptions: currState.subscriptions.concat({ id, lat, lng }),
            })
          }
          return true
        }

      case 'unsubscribe':
        if (!currState.subscriptions.some((sub) => sub.id === id)) {
          return false
        } else {
          await this.saveState({
            ...currState,
            subscriptions: currState.subscriptions.filter(
              (sub) => sub.id !== id,
            ),
          })
          return true
        }
    }
  }

  private changeRents = async (
    type: 'add' | 'remove',
    bikeNumber: string,
    finishUrl?: string,
  ): Promise<void> => {
    const currState: State = await this.getState()

    switch (type) {
      case 'add':
        await this.saveState({
          ...currState,
          rents: currState.rents.concat({
            bikeNumber,
            finishUrl: finishUrl ?? '',
          }),
        })
        break
      case 'remove':
        await this.saveState({
          ...currState,
          rents: currState.rents.filter(
            (rent) => rent.bikeNumber !== bikeNumber,
          ),
        })
    }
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
      state.liveLocation.time = DateTime.fromISO(
        state.liveLocation.time as string,
      )
    }

    return state
  }

  public stopLiveLocation = async (): Promise<void> => {
    const currState: State = await this.getState()

    await this.saveState({
      ...currState,
      liveLocation: null,
    })
  }

  public addSubscription = async (
    id: number,
    lat: number | null = null,
    lng: number | null = null,
  ): Promise<boolean> => {
    return this.changeSubscriptions('subscribe', id, lat, lng)
  }

  public removeSubscription = async (id: number): Promise<boolean> => {
    return this.changeSubscriptions('unsubscribe', id)
  }

  public addRent = async (
    bikeNumber: string,
    finishUrl: string,
  ): Promise<void> => {
    if (!(await this.rentExists(bikeNumber))) {
      await this.changeRents('add', bikeNumber, finishUrl)
    }
  }

  public removeRent = async (bikeNumber: string): Promise<void> => {
    if (await this.rentExists(bikeNumber)) {
      await this.changeRents('remove', bikeNumber)
    }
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
    const relevantSub: BikeSubscription | undefined =
      currState.subscriptions.find((s) => s.id === id)

    if (relevantSub !== undefined) {
      const newSubs: BikeSubscription[] = [
        ...currState.subscriptions.filter((s) => s.id !== id),
        { id, lat, lng },
      ]

      await this.saveState({
        ...currState,
        subscriptions: newSubs,
      })
    }
  }

  public getLiveLocation = async (): Promise<LiveLocation | null> => {
    const currState: State = await this.getState()

    return currState.liveLocation
  }

  public updateLiveLocation = async (
    bikeNumber: string,
    msgId: number,
    lat: number,
    lng: number,
    time: DateTime,
    intervalId: number | null = null,
    communityMsgId?: number,
  ): Promise<void> => {
    const currState: State = await this.getState()
    const targetIntervalId =
      intervalId ?? currState.liveLocation?.intervalId ?? 0

    await this.saveState({
      ...currState,
      liveLocation: {
        bikeNumber,
        msgIds: { admin: msgId, community: communityMsgId ?? null },
        lat,
        lng,
        time,
        intervalId: targetIntervalId,
      },
    })
  }
}
