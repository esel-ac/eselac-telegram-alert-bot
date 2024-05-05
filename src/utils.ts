import { BikeResponse, DocumentListResponse, DocumentResponse, DocumentUpdateResponse, LockFromBikeNumberResponse } from "./types.js";

export const fetchBikes = async (endpoint: string, token: string): Promise<BikeResponse[]> => {
    const response: Response = await fetch(endpoint + 'maintenance/mapdata', {
        headers: {
            Authorization: 'Token ' + token,
            Accept: 'application/json'
        }
    })

    if (response.ok && response.status === 200) {
        const resp: BikeResponse[] = await response.json() as BikeResponse[]

        return resp
    } else {
        console.error('Error while quering bikes:', response.statusText)

        const error: Error = new Error(response.statusText)
        await Promise.reject(error)
        return []
    }
}

export const fetchWikiDocument = async (baseurl: string, token: string, shareId: string): Promise<DocumentResponse> => {
    const response: Response = await fetch('https://' + baseurl + '/api/documents.info',
        {
            method: 'POST',
            headers:
            {
                Authorization: 'Bearer ' + token,
                'Content-Type': 'application/json',
                Accept: 'application/json'
            },
            body: JSON.stringify({ shareId: shareId })
        })

    if (response.ok && response.status === 200) {
        const resp: DocumentResponse = await response.json() as DocumentResponse

        return resp
    } else {
        console.error('Error while quering wiki document:', response.statusText)

        const error: Error = new Error(response.statusText)
        await Promise.reject(error)
        return { data: null }
    }
}

export const setOption = (option = 'inspection', text: string, set: string): string => {
    let cellTitle
    switch (option) {
        case 'inspection':
            cellTitle = 'Letzte Inspektion'
            break
        case 'repair':
            cellTitle = 'Letzte Reparatur'
    }

    const searchString = getOption(option, text)

    let resText = text
    const regex = new RegExp('.*\\| *' + cellTitle + ' *\\| *' + searchString.replaceAll('.', '\\.') + ' *\\|.*')

    resText = resText.replace(regex, '| ' + cellTitle + ' | ' + set + ' |')

    return resText
}

export const getOption = (option = 'inspection', text: string): string => {
    let searchString = ''
    switch (option) {
        case 'inspection':
            searchString = 'Letzte Inspektion'
            break
        case 'repair':
            searchString = 'Letzte Reparatur'
            break
    }

    const tableToEndString = text.slice(text.indexOf('|'))
    const tableString = tableToEndString.slice(0, tableToEndString.indexOf('#'))

    const resOption = tableString.split('\n')
        .find((e) => e.includes(searchString))!
        .split('|')[2].trim()

    return resOption
}

export const fetchLock = async (endpoint: string, token: string, bikeNr: string): Promise<LockFromBikeNumberResponse> => {
    const response: Response = await fetch(endpoint + 'lock/get_lock_from_bike_number', {
        method: 'POST',
        headers: {
            Authorization: 'Token ' + token,
            'Content-Type': 'application/json',
            Accept: 'application/json'
        },
        body: JSON.stringify({ bike_number: bikeNr })
    })

    if (response.ok && response.status === 200) {
        const resp: LockFromBikeNumberResponse = await response.json() as LockFromBikeNumberResponse

        return resp
    } else {
        console.error('Error while fetching Lock from Bike number:', response.statusText)

        const error: Error = new Error(response.statusText)
        await Promise.reject(error)
        return { success: false, data: null }
    }
}

export const changeLockCode = async (endpoint: string, token: string, code: string, lockId: number): Promise<{ success: boolean }> => {
    const response: Response = await fetch(endpoint + 'lock/' + lockId + '/change_code', {
        method: 'POST',
        headers: {
            Authorization: 'Token ' + token,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ code: code })
    })

    if (response.ok && response.status === 200) {
        const resp: { success: boolean } = await response.json() as { success: boolean }

        return resp
    } else {
        console.error('Error while changing Lock code:', response.statusText)

        const error: Error = new Error(response.statusText)
        await Promise.reject(error)
        return { success: false }
    }
}

export const fetchWikiDocumentList = async (baseurl: string, token: string): Promise<DocumentListResponse> => {
    const response: Response = await fetch('https://' + baseurl + '/api/documents.list',
        {
            method: 'POST',
            headers:
            {
                Authorization: 'Bearer ' + token,
                'Content-Type': 'application/json',
                Accept: 'application/json'
            },
            body: JSON.stringify({ limit: 100 })
        })

    if (response.ok && response.status === 200) {
        const resp: DocumentListResponse = await response.json() as DocumentListResponse

        return resp
    } else {
        console.error('Error while fetching Wiki Document List:', response.statusText)

        const error: Error = new Error(response.statusText)
        await Promise.reject(error)
        return { data: null, policies: [], pagination: { limit: 100, offset: 0 } }
    }
}

export const updateWikiDocument = async (baseurl: string, token: string, docId: string, replaceText: string): Promise<DocumentUpdateResponse> => {
    const response: Response = await fetch('https://' + baseurl + '/api/documents.update',
        {
            method: 'POST',
            headers:
            {
                Authorization: 'Bearer ' + token,
                'Content-Type': 'application/json',
                Accept: 'application/json'
            },
            body: JSON.stringify({ id: docId, text: replaceText })
        })

    if (response.ok && response.status === 200) {
        const resp: DocumentUpdateResponse = await response.json() as DocumentUpdateResponse

        return resp
    } else {
        console.error('Error while updating Wiki Document:', response.statusText)

        const error: Error = new Error(response.statusText)
        await Promise.reject(error)
        return { data: null, policies: [] }
    }

}