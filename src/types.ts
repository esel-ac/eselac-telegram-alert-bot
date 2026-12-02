import { DateTime } from 'luxon'

export interface LiveLocation {
  bikeNumber: string
  msgIDs: { admin: number; community: number | null }
  lat: number
  lng: number
  time: DateTime
}

export interface BikeSubscription {
  id: number
  lat: number | null
  lng: number | null
}

export interface Rent {
  startedAt: string
  bikeNumber: string
  finishUrl: string
}

export interface State {
  subscriptions: BikeSubscription[]
  liveLocation: LiveLocation | null
  rents: Rent[]
  mutedBikes: string[]
}

interface TrackerResponse {
  name: string
  macAddress: string
  rawLocation?: {
    lat: number
    lng: number
    recordedAt: string
  }
}

interface LockResponse {
  id: number
  unlockCode: string
  lockType: 'COMBINATION'
}

export interface BikeResponse {
  bikeNumber: string
  available: boolean
  vanityName: string | null
  uuid: string | null
  tracker: TrackerResponse
  lock: LockResponse
  lastInspection: string | null
}

interface ToDoItem {
  priority: 'HIGH' | 'MEDIUM' | 'LOW'
  description: string
  bikeNumber: string
}

export interface ToDosResponse {
  bikeNumber: string
  toDos: ToDoItem[]
}
