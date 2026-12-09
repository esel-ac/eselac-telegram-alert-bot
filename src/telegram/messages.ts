import {
  ChatId,
  Context,
  Message,
  SendMessageParams,
} from 'node-telegram-bot-api'
import { logger } from '../logger.js'
import { bot } from './bot.js'

const MAX_MESSAGE_LENGTH = 4095
const EPHEMERAL_MESSAGE_MS = 3000

type MessageOptions = Omit<SendMessageParams, 'chat_id' | 'text'>

const splitIntoMessages = (text: string): string[] => {
  if (text.length <= MAX_MESSAGE_LENGTH) return [text]

  const messages: string[] = []
  let message = ''

  for (const line of text.split('\n').map((l) => `${l}\n`)) {
    if (message.length + line.length > MAX_MESSAGE_LENGTH) {
      messages.push(message)
      message = line
    } else {
      message += line
    }
  }
  messages.push(message)

  return messages
}

// Resolves to the first sent message, or undefined if sending failed.
const sendInParts = async (
  text: string,
  send: (part: string) => Promise<Message>,
): Promise<Message | undefined> => {
  try {
    let first: Message | undefined
    for (const part of splitIntoMessages(text)) {
      const sent = await send(part)
      first ??= sent
    }
    return first
  } catch (err) {
    logger.error({ err }, 'Error while sending message')
    return undefined
  }
}

const triggerOf = (ctx: Context): Message => {
  const msg = ctx.message ?? ctx.channelPost
  if (msg === undefined) throw new Error('The update carries no message')
  return msg
}

const deleteMessage = async (chatID: ChatId, msgID: number): Promise<void> => {
  try {
    await bot.api.deleteMessage({ chat_id: chatID, message_id: msgID })
  } catch (err) {
    logger.debug({ err, msgID }, 'Failed to delete message')
  }
}

export const sendMessage = (
  chatID: ChatId,
  text: string,
  options: MessageOptions = {},
): Promise<Message | undefined> =>
  sendInParts(text, (part) =>
    bot.api.sendMessage({ chat_id: chatID, text: part, ...options }),
  )

// Quotes the message that triggered the update.
export const reply = (
  ctx: Context,
  text: string,
  options: MessageOptions = {},
): Promise<Message | undefined> => {
  const replyParameters = { message_id: triggerOf(ctx).message_id }

  return sendInParts(text, (part) =>
    ctx.reply(part, { reply_parameters: replyParameters, ...options }),
  )
}

// Removes the reply together with the triggering message, which may contain a lock code.
export const replyAndDelete = async (
  ctx: Context,
  text: string,
): Promise<void> => {
  const trigger = triggerOf(ctx)
  const sent = await sendInParts(text, (part) => ctx.reply(part))

  // Not awaited: updates are handled one at a time, so waiting would stall the bot.
  setTimeout(async () => {
    await deleteMessage(trigger.chat.id, trigger.message_id)

    if (sent !== undefined) {
      await deleteMessage(trigger.chat.id, sent.message_id)
    }
  }, EPHEMERAL_MESSAGE_MS)
}

export const escapeMarkdownV2 = (text: string): string =>
  text.replaceAll(/[_*[\]()~`>#+\-=|{}.!\\]/g, '\\$&')
