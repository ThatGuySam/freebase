import { FilterParseError } from '@baas/filters';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { AppError, mapDatabaseError, type ApiErrorBody } from '../errors/app-error.js';

export const notFoundHandler: RequestHandler = (_req, res) => {
  const body: ApiErrorBody = {
    error: {
      code: 'NOT_FOUND',
      message: 'Resource not found',
    },
  };
  res.status(404).json(body);
};

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  let appError: AppError;

  if (err instanceof AppError) {
    appError = err;
  } else if (err instanceof FilterParseError) {
    appError = new AppError('INVALID_FILTER', err.message, { path: err.path });
  } else if (isBodyParserSyntaxError(err)) {
    appError = new AppError('BAD_REQUEST', 'Request body contains invalid JSON');
  } else {
    appError = mapDatabaseError(err);
  }

  const body: ApiErrorBody = {
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details ? { details: appError.details } : {}),
    },
  };

  res.status(appError.status).json(body);
};

function isBodyParserSyntaxError(err: unknown): boolean {
  if (!(err instanceof SyntaxError)) {
    return false;
  }
  const maybeStatus = (err as unknown as Record<string, unknown>).status;
  return maybeStatus === 400;
}
