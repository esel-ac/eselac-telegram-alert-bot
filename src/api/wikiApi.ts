import {
  DocumentListResponse,
  DocumentResponse,
  DocumentUpdateResponse,
} from '../types.js'
import { logger } from './logger.js'

export const fetchWikiDocument = async (
  baseurl: string,
  token: string,
  shareId: string,
): Promise<DocumentResponse> => {
  const response: Response = await fetch(
    'https://' + baseurl + '/api/documents.info',
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ shareId }),
    },
  )

  if (response.ok && response.status === 200) {
    return (await response.json()) as DocumentResponse
  } else {
    logger.error(
      { statusText: response.statusText },
      'Error while querying wiki document',
    )
    throw new Error(response.statusText)
  }
}

export const fetchWikiDocumentList = async (
  baseurl: string,
  token: string,
): Promise<DocumentListResponse> => {
  const response: Response = await fetch(
    'https://' + baseurl + '/api/documents.list',
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ limit: 100 }),
    },
  )

  if (response.ok && response.status === 200) {
    return (await response.json()) as DocumentListResponse
  } else {
    logger.error(
      { statusText: response.statusText },
      'Error while fetching Wiki Document List',
    )
    throw new Error(response.statusText)
  }
}

export const updateWikiDocument = async (
  baseurl: string,
  token: string,
  docId: string,
  replaceText: string,
): Promise<DocumentUpdateResponse> => {
  const response: Response = await fetch(
    'https://' + baseurl + '/api/documents.update',
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ id: docId, text: replaceText }),
    },
  )

  if (response.ok && response.status === 200) {
    return (await response.json()) as DocumentUpdateResponse
  } else {
    logger.error(
      { statusText: response.statusText },
      'Error while updating Wiki Document',
    )
    throw new Error(response.statusText)
  }
}

export const setOption = (
  option = 'inspection',
  text: string,
  valueToSet: string,
): string => {
  const cellTitle =
    option === 'inspection' ? 'Letzte Inspektion' : 'Letzte Reparatur'
  const searchString: string = getOption(option, text)
  const regex = new RegExp(
    '.*\\| *' +
      cellTitle +
      ' *\\| *' +
      searchString.replaceAll('.', '\\.') +
      ' *\\|.*',
  )
  return text.replace(regex, '| ' + cellTitle + ' | ' + valueToSet + ' |')
}

export const getOption = (option = 'inspection', text: string): string => {
  const searchString =
    option === 'inspection' ? 'Letzte Inspektion' : 'Letzte Reparatur'
  const tableToEndString: string = text.slice(text.indexOf('|'))
  const endIdx = tableToEndString.indexOf('#')
  const tableString: string =
    endIdx === -1 ? tableToEndString : tableToEndString.slice(0, endIdx)

  return (
    tableString
      .split('\n')
      .find((line) => line.includes(searchString))
      ?.split('|')[2]
      .trim() ?? ''
  )
}
