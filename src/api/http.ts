import { logger } from '../logger.js'

interface RequestOptions {
  method?: string
  headers?: Record<string, string>
  body?: object
  // Only a response with this exact status counts as success; omit to accept any ok status.
  expectedStatus?: number
}

export const request = async (
  url: string,
  description: string,
  options: RequestOptions = {},
): Promise<string> => {
  const { method = 'GET', headers = {}, body, expectedStatus } = options

  try {
    const response: Response = await fetch(url, {
      method,
      headers: {
        Accept: 'application/json',
        ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const responseBody: string = await response.text()

    if (
      !response.ok ||
      (expectedStatus !== undefined && response.status !== expectedStatus)
    ) {
      logger.error(
        {
          status: response.status,
          statusText: response.statusText,
          body: responseBody,
        },
        `Error while ${description}`,
      )
      throw new Error(response.statusText)
    }

    return responseBody
  } catch (err) {
    logger.error({ err }, `Request error while ${description}`)
    throw err
  }
}

export const requestJson = async <T>(
  url: string,
  description: string,
  options: RequestOptions = {},
): Promise<T> => {
  const body = await request(url, description, {
    expectedStatus: 200,
    ...options,
  })

  try {
    return JSON.parse(body) as T
  } catch (err) {
    logger.error({ err }, `Parsing error while ${description}`)
    throw err
  }
}
