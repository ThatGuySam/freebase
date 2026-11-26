import nodemailer, { type Transporter } from 'nodemailer';
import type { ServerConfig } from '../config/server-config.js';
import { AppError } from '../errors/app-error.js';

const MAX_IN_MEMORY_MESSAGES = 100;

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface Mailer {
  send(msg: EmailMessage): Promise<void>;
  sentMessages: EmailMessage[];
}

export type MailerConfig = Pick<
  ServerConfig,
  | 'emailTransport'
  | 'emailFrom'
  | 'smtpHost'
  | 'smtpPort'
  | 'smtpSecure'
  | 'smtpUser'
  | 'smtpPass'
  | 'emailWebhookUrl'
>;

export function createMailer(config: MailerConfig): Mailer {
  const sentMessages: EmailMessage[] = [];
  let smtpTransporter: Transporter | null = null;

  function recordMessage(msg: EmailMessage): void {
    if (sentMessages.length >= MAX_IN_MEMORY_MESSAGES) {
      sentMessages.shift();
    }
    sentMessages.push({ ...msg });
  }

  function getSmtpTransporter(): Transporter {
    if (smtpTransporter) {
      return smtpTransporter;
    }
    if (!config.smtpHost) {
      throw new AppError(
        'INTERNAL_ERROR',
        'SMTP_HOST is required when EMAIL_TRANSPORT is set to "smtp"',
      );
    }
    smtpTransporter = nodemailer.createTransport({
      host: config.smtpHost,
      port: config.smtpPort,
      secure: config.smtpSecure,
      ...(config.smtpUser
        ? {
            auth: {
              user: config.smtpUser,
              pass: config.smtpPass ?? '',
            },
          }
        : {}),
    });
    return smtpTransporter;
  }

  return {
    sentMessages,

    async send(msg: EmailMessage): Promise<void> {
      switch (config.emailTransport) {
        case 'smtp': {
          const transporter = getSmtpTransporter();
          await transporter.sendMail({
            from: config.emailFrom,
            to: msg.to,
            subject: msg.subject,
            text: msg.text,
            ...(msg.html ? { html: msg.html } : {}),
          });
          recordMessage(msg);
          return;
        }

        case 'webhook': {
          if (!config.emailWebhookUrl) {
            throw new AppError(
              'INTERNAL_ERROR',
              'EMAIL_WEBHOOK_URL is required when EMAIL_TRANSPORT is set to "webhook"',
            );
          }
          const response = await fetch(config.emailWebhookUrl, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
            },
            body: JSON.stringify({
              from: config.emailFrom,
              ...msg,
            }),
            signal: AbortSignal.timeout(10_000),
          });
          if (!response.ok) {
            throw new AppError(
              'INTERNAL_ERROR',
              `Email webhook request failed with status ${response.status}`,
            );
          }
          recordMessage(msg);
          return;
        }

        case 'log': {
          recordMessage(msg);
          // Log metadata only — never log email body/reset tokens to stdout.
          console.info(
            JSON.stringify({
              level: 'info',
              event: 'email.logged',
              from: config.emailFrom,
              to: msg.to,
              subject: msg.subject,
            }),
          );
          return;
        }
      }
    },
  };
}
