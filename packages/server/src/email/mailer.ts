import type { ServerConfig } from '../config/server-config.js';
import { AppError } from '../errors/app-error.js';
import { EmailDeliveryError, type EmailProviderRegistry } from './email-types.js';
import { createDefaultEmailProviderRegistry } from './providers.js';

const MAX_IN_MEMORY_MESSAGES = 100;

export function createMailer(
  config: MailerConfig,
  options?: CreateMailerOptions,
): Mailer {
  const sentMessages: EmailMessage[] = [];

  function recordMessage(msg: EmailMessage): void {
    if (sentMessages.length >= MAX_IN_MEMORY_MESSAGES) {
      sentMessages.shift();
    }
    sentMessages.push({ ...msg });
  }

  const registry =
    options?.registry ?? createDefaultEmailProviderRegistry(config, recordMessage);

  return {
    sentMessages,
    registry,

    async send(msg: EmailMessage): Promise<void> {
      const provider = registry.get(config.emailTransport);
      if (!provider) {
        throw new AppError(
          'INTERNAL_ERROR',
          `Unsupported email transport "${config.emailTransport}"`,
        );
      }

      try {
        await provider.send({
          from: config.emailFrom,
          to: msg.to,
          subject: msg.subject,
          text: msg.text,
          ...(msg.html !== undefined ? { html: msg.html } : {}),
        });
      } catch (err: unknown) {
        if (err instanceof AppError) {
          throw err;
        }
        if (err instanceof EmailDeliveryError) {
          throw new AppError('INTERNAL_ERROR', err.message);
        }
        throw err;
      }
    },
  };
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface Mailer {
  send(msg: EmailMessage): Promise<void>;
  sentMessages: EmailMessage[];
  registry?: EmailProviderRegistry;
}

export interface CreateMailerOptions {
  registry?: EmailProviderRegistry;
}

export type MailerConfig = Pick<
  ServerConfig,
  | 'emailTransport'
  | 'emailFrom'
  | 'emailApiKey'
  | 'smtpHost'
  | 'smtpPort'
  | 'smtpSecure'
  | 'smtpUser'
  | 'smtpPass'
  | 'emailWebhookUrl'
>;
