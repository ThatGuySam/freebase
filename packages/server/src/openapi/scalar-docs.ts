import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

export interface ScalarDocsHtmlOptions {
  title?: string;
  openApiUrl?: string;
  bundleUrl?: string;
}

interface ScalarDocsConfiguration {
  showSidebar: boolean;
  hideClientButton: boolean;
  telemetry: boolean;
  showDeveloperTools: 'never';
  authentication: {
    preferredSecurityScheme: 'bearerAuth';
    securitySchemes: {
      bearerAuth: {
        token: string;
      };
    };
  };
}

let cachedScalarBundlePromise: Promise<Buffer> | null = null;

/**
 * Resolves the absolute filesystem path to the local `@scalar/api-reference` browser standalone
 * bundle (`dist/browser/standalone.js`) without importing Scalar's Vue SSR entrypoint.
 */
export function resolveScalarStandaloneBundlePath(): string {
  const requireFromHere = createRequire(import.meta.url);
  const entryPath = requireFromHere.resolve('@scalar/api-reference');
  return path.resolve(path.dirname(entryPath), 'browser', 'standalone.js');
}

/**
 * Reads and caches the local `@scalar/api-reference` standalone JavaScript bundle once on first
 * request so `/system/docs` operates completely offline with zero external CDN dependencies.
 */
export function resolveScalarStandaloneBundle(): Promise<Buffer> {
  if (!cachedScalarBundlePromise) {
    const bundlePath = resolveScalarStandaloneBundlePath();
    cachedScalarBundlePromise = readFile(bundlePath).catch((err: unknown) => {
      cachedScalarBundlePromise = null;
      throw err;
    });
  }
  return cachedScalarBundlePromise;
}

/**
 * Builds the self-hosted HTML5 page for `GET /system/docs`.
 *
 * Security & privacy guarantees:
 * - Zero external CDN links (`standalone.js` is served locally from `/system/docs/scalar.js`)
 * - Zero Scalar request proxy (`proxyUrl` is omitted so browser requests go directly to this server)
 * - Zero telemetry (`telemetry: false`, `showDeveloperTools: 'never'`)
 * - Pre-selects `bearerAuth` so pasting a JWT into Scalar's Authentication panel sends
 *   `Authorization: Bearer <token>` on interactive Try-It requests.
 */
export function buildScalarDocsHtml(options: ScalarDocsHtmlOptions = {}): string {
  const title = options.title ?? 'Backend-in-a-Box API Reference';
  const openApiUrl = options.openApiUrl ?? '/system/openapi.json';
  const bundleUrl = options.bundleUrl ?? '/system/docs/scalar.js';

  const configuration: ScalarDocsConfiguration = {
    showSidebar: true,
    hideClientButton: true,
    telemetry: false,
    showDeveloperTools: 'never',
    authentication: {
      preferredSecurityScheme: 'bearerAuth',
      securitySchemes: {
        bearerAuth: {
          token: '',
        },
      },
    },
  };

  const serializedConfig = escapeSingleQuotedAttr(JSON.stringify(configuration));

  return [
    '<!doctype html>',
    '<html lang="en">',
    '  <head>',
    '    <meta charset="utf-8" />',
    '    <meta name="viewport" content="width=device-width, initial-scale=1" />',
    `    <title>${escapeHtmlText(title)}</title>`,
    '    <style>',
    '      body {',
    '        margin: 0;',
    '        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;',
    '      }',
    '      .baas-docs-banner {',
    '        display: flex;',
    '        flex-wrap: wrap;',
    '        align-items: center;',
    '        justify-content: space-between;',
    '        gap: 0.5rem 1rem;',
    '        padding: 0.5rem 1rem;',
    '        font-size: 0.8125rem;',
    '        line-height: 1.4;',
    '        color: #e2e8f0;',
    '        background: #0f172a;',
    '        border-bottom: 1px solid #1e293b;',
    '      }',
    '      .baas-docs-banner code {',
    '        padding: 0.1rem 0.35rem;',
    '        border-radius: 0.25rem;',
    '        background: #1e293b;',
    '        color: #f8fafc;',
    '      }',
    '      .baas-docs-banner a {',
    '        color: #93c5fd;',
    '        text-decoration: none;',
    '      }',
    '      .baas-docs-banner a:hover {',
    '        text-decoration: underline;',
    '      }',
    '    </style>',
    '  </head>',
    '  <body>',
    '    <header class="baas-docs-banner">',
    '      <span>',
    '        <strong>Self-Hosted API Explorer</strong> &mdash; Paste a JWT into',
    '        <code>Authentication &rarr; bearerAuth</code> to send',
    '        <code>Authorization: Bearer &lt;token&gt;</code> on Try-It requests.',
    '      </span>',
    `      <a href="${escapeDoubleQuotedAttr(openApiUrl)}">OpenAPI 3.1 JSON</a>`,
    '    </header>',
    `    <script id="api-reference" data-url="${escapeDoubleQuotedAttr(openApiUrl)}" data-configuration='${serializedConfig}'></script>`,
    `    <script src="${escapeDoubleQuotedAttr(bundleUrl)}"></script>`,
    '  </body>',
    '</html>',
    '',
  ].join('\n');
}

function escapeHtmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeDoubleQuotedAttr(value: string): string {
  return escapeHtmlText(value).replace(/"/g, '&quot;');
}

function escapeSingleQuotedAttr(value: string): string {
  return escapeHtmlText(value).replace(/'/g, '&#39;');
}
