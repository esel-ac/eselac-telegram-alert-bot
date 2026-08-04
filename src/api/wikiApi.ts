import { WIKI_TOKEN } from '../config.js'
import {
  DocumentListResponse,
  DocumentResponse,
  DocumentUpdateResponse,
} from '../types.js'
import { requestJson } from './http.js'
import { logger } from './logger.js'

const wikiHeaders = { Authorization: 'Bearer ' + WIKI_TOKEN }

const wikiRequest = async <T>(
  baseurl: string,
  endpoint: string,
  description: string,
  body: object,
): Promise<T> =>
  requestJson<T>(`https://${baseurl}/api/${endpoint}`, description, {
    method: 'POST',
    headers: wikiHeaders,
    body,
  })

export const fetchWikiDocument = async (
  baseurl: string,
  shareID: string,
): Promise<DocumentResponse> =>
  wikiRequest<DocumentResponse>(
    baseurl,
    'documents.info',
    'querying wiki document',
    { shareId: shareID },
  )

export const fetchWikiDocumentList = async (
  baseurl: string,
): Promise<DocumentListResponse> =>
  wikiRequest<DocumentListResponse>(
    baseurl,
    'documents.list',
    'fetching Wiki Document List',
    { limit: 100 },
  )

export const updateWikiDocument = async (
  baseurl: string,
  docID: string,
  replaceText: string,
): Promise<DocumentUpdateResponse> =>
  wikiRequest<DocumentUpdateResponse>(
    baseurl,
    'documents.update',
    'updating Wiki Document',
    { id: docID, text: replaceText },
  )

// Binary payload, so it cannot go through the JSON/text request helper.
export const fetchWikiAttachment = async (
  baseurl: string,
  attachmentID: string,
): Promise<Buffer | null> => {
  try {
    const response: Response = await fetch(
      `https://${baseurl}/api/attachments.redirect?id=${attachmentID}`,
      { headers: wikiHeaders },
    )

    if (!response.ok || response.status !== 200) {
      logger.error(
        { status: response.status, statusText: response.statusText },
        'Error while fetching Wiki attachment',
      )
      return null
    }

    return Buffer.from(await response.arrayBuffer())
  } catch (err) {
    logger.error({ err }, 'Request error while fetching Wiki attachment')
    return null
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
  const endIDx = tableToEndString.indexOf('#')
  const tableString: string =
    endIDx === -1 ? tableToEndString : tableToEndString.slice(0, endIDx)

  return (
    tableString
      .split('\n')
      .find((line) => line.includes(searchString))
      ?.split('|')[2]
      .trim() ?? ''
  )
}
