const DIGITS_PATTERN = /^\d+$/;

interface CronFieldSpec {
  readonly name: string;
  readonly min: number;
  readonly max: number;
  readonly wildcardMax: number;
  readonly normalize?: (value: number) => number;
}

const MINUTE_SPEC: CronFieldSpec = {
  name: 'minute',
  min: 0,
  max: 59,
  wildcardMax: 59,
};

const HOUR_SPEC: CronFieldSpec = {
  name: 'hour',
  min: 0,
  max: 23,
  wildcardMax: 23,
};

const DAY_OF_MONTH_SPEC: CronFieldSpec = {
  name: 'day-of-month',
  min: 1,
  max: 31,
  wildcardMax: 31,
};

const MONTH_SPEC: CronFieldSpec = {
  name: 'month',
  min: 1,
  max: 12,
  wildcardMax: 12,
};

const DAY_OF_WEEK_SPEC: CronFieldSpec = {
  name: 'day-of-week',
  min: 0,
  max: 7,
  wildcardMax: 6,
  normalize: (value: number) => (value === 7 ? 0 : value),
};

export function parseCronExpression(expr: string): ParsedCron {
  if (typeof expr !== 'string') {
    throw new Error('Cron expression must be a string');
  }

  const normalized = expr.trim();
  if (normalized.length === 0) {
    throw new Error('Cron expression cannot be empty');
  }

  const fields = normalized.split(/\s+/);
  if (fields.length !== 5) {
    throw new Error(
      `Invalid cron expression "${expr}": expected 5 fields (minute hour day-of-month month day-of-week), received ${fields.length}`,
    );
  }

  const [rawMinute, rawHour, rawDayOfMonth, rawMonth, rawDayOfWeek] = fields as [
    string,
    string,
    string,
    string,
    string,
  ];

  const minutes = parseCronField(rawMinute, MINUTE_SPEC);
  const hours = parseCronField(rawHour, HOUR_SPEC);
  const daysOfMonth = parseCronField(rawDayOfMonth, DAY_OF_MONTH_SPEC);
  const months = parseCronField(rawMonth, MONTH_SPEC);
  const daysOfWeek = parseCronField(rawDayOfWeek, DAY_OF_WEEK_SPEC);

  return {
    expression: fields.join(' '),
    minutes,
    hours,
    daysOfMonth,
    months,
    daysOfWeek,
    isDayOfMonthWildcard: rawDayOfMonth === '*',
    isDayOfWeekWildcard: rawDayOfWeek === '*',
  };
}

export function isValidCronExpression(expr: string): boolean {
  try {
    parseCronExpression(expr);
    return true;
  } catch {
    return false;
  }
}

export function floorDateToUtcMinute(date: Date): Date {
  const timeMs = date.getTime();
  if (!Number.isFinite(timeMs)) {
    throw new Error('Invalid Date passed to floorDateToUtcMinute');
  }

  return new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate(),
      date.getUTCHours(),
      date.getUTCMinutes(),
      0,
      0,
    ),
  );
}

export function matchesCronUtc(parsed: ParsedCron, date: Date): boolean {
  if (!Number.isFinite(date.getTime())) {
    return false;
  }

  const minute = date.getUTCMinutes();
  const hour = date.getUTCHours();
  const dayOfMonth = date.getUTCDate();
  const month = date.getUTCMonth() + 1;
  const dayOfWeek = date.getUTCDay();

  if (
    !parsed.minutes.has(minute) ||
    !parsed.hours.has(hour) ||
    !parsed.months.has(month)
  ) {
    return false;
  }

  const matchesDayOfMonth = parsed.daysOfMonth.has(dayOfMonth);
  const matchesDayOfWeek = parsed.daysOfWeek.has(dayOfWeek);

  if (!parsed.isDayOfMonthWildcard && !parsed.isDayOfWeekWildcard) {
    return matchesDayOfMonth || matchesDayOfWeek;
  }

  return matchesDayOfMonth && matchesDayOfWeek;
}

function parseCronField(rawField: string, spec: CronFieldSpec): ReadonlySet<number> {
  if (rawField.length === 0) {
    throw new Error(`Invalid empty ${spec.name} field in cron expression`);
  }

  const values = new Set<number>();
  const segments = rawField.split(',');

  for (const segment of segments) {
    if (segment.length === 0) {
      throw new Error(`Invalid empty list item in ${spec.name} field "${rawField}"`);
    }
    parseCronSegment(segment, spec, values);
  }

  if (values.size === 0) {
    throw new Error(`Cron ${spec.name} field "${rawField}" matched no values`);
  }

  return values;
}

function parseCronSegment(
  segment: string,
  spec: CronFieldSpec,
  target: Set<number>,
): void {
  const slashParts = segment.split('/');
  if (slashParts.length > 2) {
    throw new Error(`Invalid step syntax "${segment}" in ${spec.name} field`);
  }

  const rangePart = slashParts[0] ?? '';
  const stepPart = slashParts[1];

  let step = 1;
  const hasStep = stepPart !== undefined;
  if (hasStep) {
    if (stepPart.length === 0 || !DIGITS_PATTERN.test(stepPart)) {
      throw new Error(
        `Invalid step value "${stepPart}" in ${spec.name} field "${segment}": step must be a positive integer`,
      );
    }
    step = Number.parseInt(stepPart, 10);
    if (!Number.isSafeInteger(step) || step <= 0) {
      throw new Error(
        `Invalid step value "${stepPart}" in ${spec.name} field "${segment}": step must be greater than 0`,
      );
    }
  }

  if (rangePart === '*') {
    for (let v = spec.min; v <= spec.wildcardMax; v += step) {
      target.add(spec.normalize ? spec.normalize(v) : v);
    }
    return;
  }

  if (rangePart.includes('-')) {
    const dashParts = rangePart.split('-');
    if (dashParts.length !== 2) {
      throw new Error(`Invalid range syntax "${segment}" in ${spec.name} field`);
    }

    const startRaw = dashParts[0] ?? '';
    const endRaw = dashParts[1] ?? '';
    const start = parseBoundedInt(startRaw, spec, segment);
    const end = parseBoundedInt(endRaw, spec, segment);

    if (start > end) {
      throw new Error(
        `Invalid range "${rangePart}" in ${spec.name} field: min (${start}) cannot exceed max (${end})`,
      );
    }

    for (let v = start; v <= end; v += step) {
      target.add(spec.normalize ? spec.normalize(v) : v);
    }
    return;
  }

  if (hasStep) {
    throw new Error(
      `Invalid step syntax "${segment}" in ${spec.name} field: steps require "*" or a "min-max" range`,
    );
  }

  const single = parseBoundedInt(rangePart, spec, segment);
  target.add(spec.normalize ? spec.normalize(single) : single);
}

function parseBoundedInt(raw: string, spec: CronFieldSpec, segment: string): number {
  if (raw.length === 0 || !DIGITS_PATTERN.test(raw)) {
    throw new Error(
      `Invalid value "${raw}" in ${spec.name} field "${segment}": expected integer between ${spec.min} and ${spec.max}`,
    );
  }

  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < spec.min || parsed > spec.max) {
    throw new Error(
      `Value ${raw} out of range in ${spec.name} field "${segment}": allowed range is ${spec.min}..${spec.max}`,
    );
  }

  return parsed;
}

export interface ParsedCron {
  readonly expression: string;
  readonly minutes: ReadonlySet<number>;
  readonly hours: ReadonlySet<number>;
  readonly daysOfMonth: ReadonlySet<number>;
  readonly months: ReadonlySet<number>;
  readonly daysOfWeek: ReadonlySet<number>;
  readonly isDayOfMonthWildcard: boolean;
  readonly isDayOfWeekWildcard: boolean;
}
