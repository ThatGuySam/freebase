import nodemailer, { type Transporter } from 'nodemailer';
import {
  EmailDeliveryError,
  isPermanentEmailError,
  type EmailProvider,
  type EmailProviderRegistry,
  type OutboundEmail,
} from './email-types.js';

const DEFAULT_HTTP_TIMEOUT_MS = 10_000;
const MAX_ERROR_SNIPPET_LENGTH = 500;
const MAX_TRUNCATED_PREVIEW_BYTES = 4_096;

export const MAX_PROVIDER_ERROR_RESPONSE_BYTES = 262_144;

export function createEmailProviderRegistry(
  initialProviders?: EmailProvider[],
): EmailProviderRegistry {
  const providers = new Map<string, EmailProvider>();

  const registry: EmailProviderRegistry = {
    register(provider: EmailProvider): void {
      const normalizedName = normalizeProviderName(provider.name);
      if (normalizedName.length === 0) {
        throw new Error('Email provider name must not be empty');
      }
      providers.set(normalizedName, provider);
    },

    get(name: string): EmailProvider | undefined {
      return providers.get(normalizeProviderName(name));
    },

    list(): string[] {
      return Array.from(providers.keys());
    },
  };

  if (initialProviders) {
    for (const provider of initialProviders) {
      registry.register(provider);
    }
  }

  return registry;
}

export function createLogEmailProvider(options?: LogEmailProviderOptions): EmailProvider {
  return {
    name: 'log',
    send(email: OutboundEmail): Promise<void> {
      options?.onRecordMessage?.({
        to: email.to,
        subject: email.subject,
        text: email.text ?? '',
        ...(email.html !== undefined ? { html: email.html } : {}),
      });

      // Log envelope metadata only — never log email body or secret tokens to stdout.
      console.info(
        JSON.stringify({
          level: 'info',
          event: 'email.logged',
          from: email.from,
          to: email.to,
          subject: email.subject,
        }),
      );
      return Promise.resolve();
    },
  };
}

export function createResendEmailProvider(
  options: ResendEmailProviderOptions,
): EmailProvider {
  return {
    name: 'resend',
    async send(email: OutboundEmail): Promise<void> {
      const apiKey = options.apiKey?.trim();
      if (!apiKey) {
        throw new EmailDeliveryError(
          'EMAIL_API_KEY is required when EMAIL_TRANSPORT is set to "resend"',
          { permanent: true },
        );
      }

      const baseUrl = (options.baseUrl ?? 'https://api.resend.com').replace(/\/+$/, '');
      const timeoutMs = options.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;

      let response: Response;
      try {
        response = await fetch(`${baseUrl}/emails`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: email.from,
            to: [email.to],
            subject: email.subject,
            ...(email.text !== undefined ? { text: email.text } : {}),
            ...(email.html !== undefined ? { html: email.html } : {}),
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err: unknown) {
        if (err instanceof EmailDeliveryError) {
          throw err;
        }
        const safeMessage = redactSecretFromText(
          err instanceof Error && err.message.length > 0 ? err.message : 'Network error',
          apiKey,
        );
        throw new EmailDeliveryError(`Resend request failed: ${safeMessage}`, {
          permanent: false,
          cause: err,
        });
      }

      if (response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return;
      }

      const detail = await readSafeErrorDetail(response, [apiKey]);
      const suffix = detail ? `: ${detail}` : '';

      if (isTransientHttpStatus(response.status)) {
        throw new EmailDeliveryError(
          `Resend request failed with status ${response.status}${suffix}`,
          { permanent: false, statusCode: response.status },
        );
      }

      throw new EmailDeliveryError(
        `Resend rejected email with status ${response.status}${suffix}`,
        { permanent: true, statusCode: response.status },
      );
    },
  };
}

export function createSmtpEmailProvider(
  options: SmtpEmailProviderOptions,
): EmailProvider {
  let smtpTransporter: Transporter | null = null;

  function getTransporter(): Transporter {
    if (smtpTransporter) {
      return smtpTransporter;
    }
    if (!options.host || options.host.trim().length === 0) {
      throw new EmailDeliveryError(
        'SMTP_HOST is required when EMAIL_TRANSPORT is set to "smtp"',
        { permanent: true },
      );
    }

    smtpTransporter = nodemailer.createTransport({
      host: options.host,
      port: options.port,
      secure: options.secure,
      ...(options.user
        ? {
            auth: {
              user: options.user,
              pass: options.pass ?? '',
            },
          }
        : {}),
    });
    return smtpTransporter;
  }

  return {
    name: 'smtp',
    async send(email: OutboundEmail): Promise<void> {
      const transporter = getTransporter();
      try {
        await transporter.sendMail({
          from: email.from,
          to: email.to,
          subject: email.subject,
          ...(email.text !== undefined ? { text: email.text } : {}),
          ...(email.html !== undefined ? { html: email.html } : {}),
        });
      } catch (err: unknown) {
        if (err instanceof EmailDeliveryError) {
          throw err;
        }
        const permanent = isPermanentEmailError(err);
        const responseCode =
          typeof err === 'object' &&
          err !== null &&
          'responseCode' in err &&
          typeof (err as { responseCode?: unknown }).responseCode === 'number'
            ? (err as { responseCode: number }).responseCode
            : undefined;
        const rawMessage =
          err instanceof Error && err.message.length > 0
            ? err.message
            : 'SMTP email delivery failed';
        const message = redactSecretsFromText(rawMessage, [options.pass]);

        throw new EmailDeliveryError(message, {
          permanent,
          ...(responseCode !== undefined ? { statusCode: responseCode } : {}),
          cause: err,
        });
      }
    },
  };
}

export function createWebhookEmailProvider(
  options: WebhookEmailProviderOptions,
): EmailProvider {
  return {
    name: 'webhook',
    async send(email: OutboundEmail): Promise<void> {
      const webhookUrl = options.webhookUrl?.trim();
      if (!webhookUrl) {
        throw new EmailDeliveryError(
          'EMAIL_WEBHOOK_URL is required when EMAIL_TRANSPORT is set to "webhook"',
          { permanent: true },
        );
      }

      const timeoutMs = options.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;

      let response: Response;
      try {
        response = await fetch(webhookUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: email.from,
            to: email.to,
            subject: email.subject,
            ...(email.text !== undefined ? { text: email.text } : {}),
            ...(email.html !== undefined ? { html: email.html } : {}),
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err: unknown) {
        if (err instanceof EmailDeliveryError) {
          throw err;
        }
        const safeMessage = redactSecretFromText(
          err instanceof Error && err.message.length > 0 ? err.message : 'Network error',
          webhookUrl,
        );
        throw new EmailDeliveryError(`Email webhook request failed: ${safeMessage}`, {
          permanent: false,
          cause: err,
        });
      }

      if (response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return;
      }

      const detail = await readSafeErrorDetail(response, [webhookUrl]);
      const suffix = detail ? `: ${detail}` : '';

      if (isTransientHttpStatus(response.status)) {
        throw new EmailDeliveryError(
          `Email webhook request failed with status ${response.status}${suffix}`,
          { permanent: false, statusCode: response.status },
        );
      }

      throw new EmailDeliveryError(
        `Email webhook request failed with status ${response.status}${suffix}`,
        { permanent: true, statusCode: response.status },
      );
    },
  };
}

export function createDefaultEmailProviderRegistry(
  config: DefaultEmailProvidersConfig,
  onRecordLogMessage?: (msg: RecordedLogEmailMessage) => void,
): EmailProviderRegistry {
  return createEmailProviderRegistry([
    createLogEmailProvider(
      onRecordLogMessage ? { onRecordMessage: onRecordLogMessage } : undefined,
    ),
    createResendEmailProvider({
      apiKey: config.emailApiKey,
    }),
    createSmtpEmailProvider({
      host: config.smtpHost,
      port: config.smtpPort,
      secure: config.smtpSecure,
      user: config.smtpUser,
      pass: config.smtpPass,
    }),
    createWebhookEmailProvider({
      webhookUrl: config.emailWebhookUrl,
    }),
  ]);
}

function normalizeProviderName(name: string): string {
  return name.trim().toLowerCase();
}

function isTransientHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function redactSecretFromText(text: string, secret?: string): string {
  if (!secret || secret.length === 0) {
    return text;
  }
  return text.split(secret).join('[REDACTED]');
}

function redactSecretsFromText(
  text: string,
  secrets?: readonly (string | undefined)[],
): string {
  if (!secrets || secrets.length === 0) {
    return text;
  }
  let sanitized = text;
  for (const rawSecret of secrets) {
    if (typeof rawSecret === 'string' && rawSecret.length > 0) {
      sanitized = redactSecretFromText(sanitized, rawSecret);
      const trimmedSecret = rawSecret.trim();
      if (trimmedSecret.length > 0 && trimmedSecret !== rawSecret) {
        sanitized = redactSecretFromText(sanitized, trimmedSecret);
      }
    }
  }
  return sanitized;
}

function stripNullCharacters(input: string): string {
  return input.includes('\0') ? input.replace(/\0/g, '') : input;
}

function decodeSafeUtf8(buffer: Buffer): string {
  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
  return stripNullCharacters(decoded);
}

async function readBoundedResponseText(
  response: Response,
  maxBytes: number,
): Promise<{ text: string; exceededLimit: boolean }> {
  const bodyStream = response.body as ReadableStream<Uint8Array> | null;
  const rawContentLength = response.headers.get('content-length');
  if (rawContentLength) {
    const advertisedBytes = Number.parseInt(rawContentLength.trim(), 10);
    if (Number.isSafeInteger(advertisedBytes) && advertisedBytes > maxBytes) {
      if (!bodyStream) {
        return { text: '', exceededLimit: true };
      }
      const previewReader = bodyStream.getReader();
      const previewChunks: Buffer[] = [];
      let previewBytes = 0;
      try {
        while (previewBytes < MAX_TRUNCATED_PREVIEW_BYTES) {
          const { done, value } = await previewReader.read();
          if (done || value.byteLength === 0) {
            break;
          }
          const take = Math.min(
            value.byteLength,
            MAX_TRUNCATED_PREVIEW_BYTES - previewBytes,
          );
          previewChunks.push(Buffer.from(value.subarray(0, take)));
          previewBytes += take;
        }
        await previewReader.cancel().catch(() => undefined);
      } finally {
        previewReader.releaseLock();
      }
      return {
        text: decodeSafeUtf8(Buffer.concat(previewChunks)),
        exceededLimit: true,
      };
    }
  }

  if (!bodyStream) {
    const fallbackText = await response.text();
    const buf = Buffer.from(fallbackText, 'utf8');
    if (buf.byteLength > maxBytes) {
      return {
        text: decodeSafeUtf8(buf.subarray(0, MAX_TRUNCATED_PREVIEW_BYTES)),
        exceededLimit: true,
      };
    }
    return {
      text: stripNullCharacters(fallbackText),
      exceededLimit: false,
    };
  }

  const reader = bodyStream.getReader();
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  let exceededLimit = false;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value.byteLength === 0) {
        continue;
      }
      const nextTotal = totalBytes + value.byteLength;
      if (nextTotal > maxBytes) {
        exceededLimit = true;
        const remainingPreview = MAX_TRUNCATED_PREVIEW_BYTES - totalBytes;
        if (remainingPreview > 0) {
          chunks.push(Buffer.from(value.subarray(0, remainingPreview)));
        }
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(Buffer.from(value));
      totalBytes = nextTotal;
    }
  } finally {
    reader.releaseLock();
  }

  if (exceededLimit) {
    const previewBuffer = Buffer.concat(chunks).subarray(0, MAX_TRUNCATED_PREVIEW_BYTES);
    return {
      text: decodeSafeUtf8(previewBuffer),
      exceededLimit: true,
    };
  }

  return {
    text: decodeSafeUtf8(Buffer.concat(chunks)),
    exceededLimit: false,
  };
}

async function readSafeErrorDetail(
  response: Response,
  redactSecrets?: readonly (string | undefined)[],
): Promise<string | undefined> {
  try {
    const { text: rawText, exceededLimit } = await readBoundedResponseText(
      response,
      MAX_PROVIDER_ERROR_RESPONSE_BYTES,
    );
    const trimmed = rawText.trim();
    if (trimmed.length === 0) {
      return undefined;
    }

    let detail = trimmed;
    if (!exceededLimit) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (
          typeof parsed === 'object' &&
          parsed !== null &&
          'message' in parsed &&
          typeof (parsed as { message?: unknown }).message === 'string'
        ) {
          const parsedMessage = stripNullCharacters(
            (parsed as { message: string }).message,
          ).trim();
          if (parsedMessage.length > 0) {
            detail = parsedMessage;
          }
        }
      } catch {
        // Response body is not JSON; use bounded plain-text snippet.
      }
    }

    const sanitized = redactSecretsFromText(detail, redactSecrets);
    if (sanitized.length > MAX_ERROR_SNIPPET_LENGTH) {
      return `${sanitized.slice(0, MAX_ERROR_SNIPPET_LENGTH)}...`;
    }
    if (exceededLimit) {
      return `${sanitized}...`;
    }
    return sanitized;
  } catch {
    return undefined;
  }
}

export interface RecordedLogEmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface LogEmailProviderOptions {
  onRecordMessage?: (msg: RecordedLogEmailMessage) => void;
}

export interface ResendEmailProviderOptions {
  apiKey?: string;
  baseUrl?: string;
  timeoutMs?: number;
}

export interface SmtpEmailProviderOptions {
  host?: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
}

export interface WebhookEmailProviderOptions {
  webhookUrl?: string;
  timeoutMs?: number;
}

export interface DefaultEmailProvidersConfig {
  emailApiKey?: string;
  smtpHost?: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser?: string;
  smtpPass?: string;
  emailWebhookUrl?: string;
}
