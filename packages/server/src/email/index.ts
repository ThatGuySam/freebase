export { createEmailService, validateSendEmailPayload } from './email-service.js';
export {
  EmailDeliveryError,
  isPermanentEmailError,
  type EmailDeliveryErrorOptions,
  type EmailProvider,
  type EmailProviderRegistry,
  type EmailService,
  type EmailServiceConfig,
  type EmailServiceDependencies,
  type EmailStatus,
  type OutboundEmail,
  type QueuedEmailSummary,
  type SendEmailInput,
  type SystemEmailEnvelopeRow,
} from './email-types.js';
export {
  createMailer,
  type CreateMailerOptions,
  type EmailMessage,
  type Mailer,
  type MailerConfig,
} from './mailer.js';
export {
  createDefaultEmailProviderRegistry,
  createEmailProviderRegistry,
  createLogEmailProvider,
  createResendEmailProvider,
  createSmtpEmailProvider,
  createWebhookEmailProvider,
  MAX_PROVIDER_ERROR_RESPONSE_BYTES,
  type DefaultEmailProvidersConfig,
  type LogEmailProviderOptions,
  type RecordedLogEmailMessage,
  type ResendEmailProviderOptions,
  type SmtpEmailProviderOptions,
  type WebhookEmailProviderOptions,
} from './providers.js';
