import type { AccessGate } from '../access/access-gate.js';
import type { RequestActor } from '../auth/request-actor.js';
import type { DatabaseClient } from '../db/database-types.js';
import { AppError } from '../errors/app-error.js';
import type { SchemaRegistry } from '../schema/schema-types.js';
import type { Mailer } from './mailer.js';

export class EmailDeliveryError extends Error {
  public readonly permanent: boolean;
  public readonly statusCode?: number;

  constructor(message: string, options: EmailDeliveryErrorOptions) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'EmailDeliveryError';
    this.permanent = options.permanent;
    if (options.statusCode !== undefined) {
      this.statusCode = options.statusCode;
    }
  }
}

export function isPermanentEmailError(err: unknown): boolean {
  if (err instanceof EmailDeliveryError) {
    return err.permanent;
  }

  if (err instanceof AppError) {
    return (
      err.code === 'BAD_REQUEST' ||
      err.code === 'VALIDATION_ERROR' ||
      err.code === 'UNAUTHORIZED' ||
      err.code === 'FORBIDDEN'
    );
  }

  if (typeof err === 'object' && err !== null) {
    if ('responseCode' in err) {
      const responseCode = (err as { responseCode?: unknown }).responseCode;
      if (typeof responseCode === 'number' && Number.isFinite(responseCode)) {
        if (responseCode >= 500 && responseCode < 600) {
          return true;
        }
        if (responseCode >= 400 && responseCode < 500) {
          return false;
        }
      }
    }

    if ('code' in err && (err as { code?: unknown }).code === 'EAUTH') {
      return true;
    }
  }

  return false;
}

export interface EmailDeliveryErrorOptions {
  readonly permanent: boolean;
  readonly statusCode?: number;
  readonly cause?: unknown;
}

export interface OutboundEmail {
  from: string;
  to: string;
  subject: string;
  text?: string;
  html?: string;
}

export interface EmailProvider {
  readonly name: string;
  send(email: OutboundEmail): Promise<void>;
}

export interface EmailProviderRegistry {
  register(provider: EmailProvider): void;
  get(name: string): EmailProvider | undefined;
  list(): string[];
}

export type EmailStatus = 'pending' | 'sending' | 'sent' | 'failed';

export interface SystemEmailEnvelopeRow {
  id: string;
  status: EmailStatus;
  to_address: string;
  subject: string;
  sent_by_user_id: string | null;
  attempts: number;
  next_run_at: string;
  locked_at: string | null;
  last_error: string | null;
  sent_at: string | null;
  created_at: string;
}

export interface QueuedEmailSummary {
  id: string;
  status: EmailStatus;
  to_address: string;
  subject: string;
  created_at: string;
}

export interface SendEmailInput {
  to: string;
  subject: string;
  text?: string;
  html?: string;
}

export interface EmailServiceConfig {
  databaseSchema: string;
  enableSystemTables: boolean;
  emailTransport: string;
  emailFrom: string;
  emailApiKey?: string;
  smtpPass?: string;
  emailWebhookUrl?: string;
  maxNestingDepth?: number;
}

export interface EmailServiceDependencies {
  dbClient: DatabaseClient;
  config: EmailServiceConfig;
  accessGate: AccessGate;
  getSchemaRegistry: () => SchemaRegistry;
  providerRegistry: EmailProviderRegistry;
  customMailer?: Mailer;
  pollIntervalMs?: number;
  concurrency?: number;
  staleLockMs?: number;
  maxAttempts?: number;
  onError?: (err: unknown) => void;
}

export interface EmailService {
  sendEmail(actor: RequestActor, rawInput: unknown): Promise<QueuedEmailSummary>;
  enqueueSystemEmail(input: SendEmailInput): Promise<void>;
  start(): void;
  stop(): Promise<void>;
  wake(): void;
  processDueEmailsOnce(): Promise<void>;
}
