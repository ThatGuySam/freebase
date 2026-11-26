export const ERROR_CATALOG = {
  BAD_REQUEST: { status: 400, defaultMessage: 'Invalid request' },
  UNKNOWN_FIELD: { status: 400, defaultMessage: 'Unknown field or relation' },
  INVALID_FILTER: { status: 400, defaultMessage: 'Invalid filter expression' },
  INVALID_CURSOR: {
    status: 400,
    defaultMessage: 'Invalid or tampered pagination cursor',
  },
  LIMIT_EXCEEDED: { status: 400, defaultMessage: 'Request exceeds server limits' },
  UNAUTHORIZED: { status: 401, defaultMessage: 'Authentication required' },
  READ_ONLY_VIEW: { status: 403, defaultMessage: 'Views are read-only' },
  RESERVED_TABLE: {
    status: 403,
    defaultMessage: 'Table name is reserved by the platform',
  },
  INSUFFICIENT_DB_PRIVILEGES: {
    status: 403,
    defaultMessage: 'Database user lacks privileges for this schema operation',
  },
  NOT_FOUND: { status: 404, defaultMessage: 'Resource not found' },
  CONFLICT: { status: 409, defaultMessage: 'Record conflicts with an existing value' },
  VALIDATION_ERROR: { status: 422, defaultMessage: 'Data failed validation constraints' },
  DATABASE_UNAVAILABLE: { status: 503, defaultMessage: 'Database is unavailable' },
  QUERY_TIMEOUT: { status: 504, defaultMessage: 'Database query timed out' },
  INTERNAL_ERROR: { status: 500, defaultMessage: 'Internal server error' },
} as const;

export type ErrorCode = keyof typeof ERROR_CATALOG;

export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly status: number;
  public readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, message?: string, details?: Record<string, unknown>) {
    const entry = ERROR_CATALOG[code];
    super(message ?? entry.defaultMessage);
    this.name = 'AppError';
    this.code = code;
    this.status = entry.status;
    this.details = details;
  }
}

export function mapDatabaseError(
  err: unknown,
  contextDetails?: Record<string, unknown>,
): AppError {
  if (err instanceof AppError) {
    if (contextDetails) {
      return new AppError(err.code, err.message, {
        ...err.details,
        ...contextDetails,
      });
    }
    return err;
  }

  if (isPostgresDatabaseError(err)) {
    const pgCode = err.code;
    const baseDetails: Record<string, unknown> = {
      ...contextDetails,
      ...(err.constraint ? { constraint: err.constraint } : {}),
      ...(err.column ? { column: err.column } : {}),
    };

    switch (pgCode) {
      case '23505':
        return new AppError(
          'CONFLICT',
          'Duplicate value violates unique constraint',
          baseDetails,
        );
      case '2BP01':
        return new AppError(
          'CONFLICT',
          'Cannot delete because other database objects depend on it',
          baseDetails,
        );
      case '42P07':
      case '42701':
      case '42710':
        return new AppError('CONFLICT', 'Schema object already exists', baseDetails);
      case '42501':
        return new AppError(
          'INSUFFICIENT_DB_PRIVILEGES',
          'Database user lacks privileges for this schema operation',
          baseDetails,
        );
      case '23503':
        return new AppError(
          'VALIDATION_ERROR',
          'Referenced record does not exist or is still referenced',
          baseDetails,
        );
      case '23502':
        return new AppError(
          'VALIDATION_ERROR',
          err.column
            ? `Column "${err.column}" cannot be null`
            : 'Required column cannot be null',
          baseDetails,
        );
      case '23514':
        return new AppError(
          'VALIDATION_ERROR',
          'Value violates table check constraint',
          baseDetails,
        );
      case '22P02':
      case '22P05':
      case '22001':
      case '22003':
      case '22007':
      case '22008':
      case '22021':
      case '42804':
      case '42846':
        return new AppError(
          'VALIDATION_ERROR',
          'Invalid value format or range for column type',
          baseDetails,
        );
      case '42830':
        return new AppError(
          'VALIDATION_ERROR',
          'Referenced column must have a primary key or unique constraint',
          baseDetails,
        );
      case '0A000':
        return new AppError(
          'CONFLICT',
          'Operation not supported because another database object (such as a view) depends on this column',
          baseDetails,
        );
      case '42704':
        return new AppError(
          'BAD_REQUEST',
          'Column type does not support B-tree indexing or unique constraints',
          baseDetails,
        );
      case '42P01':
      case '42703':
        return new AppError(
          'NOT_FOUND',
          pgCode === '42P01' ? 'Table not found' : 'Column not found',
          baseDetails,
        );
      case '54000':
        return new AppError(
          'VALIDATION_ERROR',
          'Existing values exceed Postgres index size limit',
          baseDetails,
        );
      case '55P03':
      case '40P01':
        return new AppError(
          'CONFLICT',
          'Table is busy with active queries; please retry',
          baseDetails,
        );
      case '57014':
        return new AppError(
          'QUERY_TIMEOUT',
          'Database query exceeded the maximum allowed execution time',
          contextDetails,
        );
      case '08000':
      case '08003':
      case '08006':
      case '57P01':
      case '57P03':
        return new AppError(
          'DATABASE_UNAVAILABLE',
          'Database connection failed',
          contextDetails,
        );
      default:
        break;
    }
  }

  return new AppError('INTERNAL_ERROR', 'Unexpected database error', contextDetails);
}

function isPostgresDatabaseError(err: unknown): err is PostgresErrorLike {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    typeof (err as { code?: unknown }).code === 'string'
  );
}

export interface PostgresErrorLike {
  code: string;
  detail?: string;
  constraint?: string;
  column?: string;
  table?: string;
}

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: Record<string, unknown>;
  };
}
