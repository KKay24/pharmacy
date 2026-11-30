/**
 * Development-only diagnostics. Never pass raw request/response objects to a
 * production console: Axios objects can contain URLs, headers, and payloads.
 */
type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const SENSITIVE_KEY =
  /authorization|cookie|token|password|secret|api.?key|patient|prescription|email|phone|address|baseurl|url|headers|payload|body|customer/i;
const SENSITIVE_VALUE = /(?:https?:\/\/|bearer\s+\S+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/i;

export function isSensitiveLogKey(key: string): boolean {
  return SENSITIVE_KEY.test(key);
}

function isDevEnvironment(): boolean {
  return typeof __DEV__ !== 'undefined' && Boolean(__DEV__);
}

export function sanitizeLogMeta(
  meta?: Record<string, unknown>
): Record<string, string | number | boolean> | undefined {
  if (!meta || typeof meta !== 'object') return undefined;
  const sanitized: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (isSensitiveLogKey(key)) {
      sanitized[key] = '[REDACTED]';
      continue;
    }
    if (typeof value === 'string') {
      sanitized[key] = SENSITIVE_VALUE.test(value) ? '[REDACTED]' : value.slice(0, 120);
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      sanitized[key] = value;
    }
  }
  return Object.keys(sanitized).length ? sanitized : undefined;
}

export function safeErrorDetails(
  error: unknown,
  meta?: Record<string, unknown>
): Record<string, string | number | boolean> | undefined {
  const details: Record<string, string | number | boolean> = {
    ...(sanitizeLogMeta(meta) ?? {}),
  };

  if (error && typeof error === 'object') {
    const candidate = error as {
      code?: unknown;
      response?: { status?: unknown };
    };
    if (typeof candidate.code === 'string' && !SENSITIVE_VALUE.test(candidate.code)) {
      details.code = candidate.code;
    }
    if (typeof candidate.response?.status === 'number') {
      details.status = candidate.response.status;
    }
  }

  return Object.keys(details).length ? details : undefined;
}

function write(level: LogLevel, event: string, error?: unknown, meta?: Record<string, unknown>) {
  if (!isDevEnvironment()) return;
  const details = safeErrorDetails(error, meta);
  const consoleMethod = console[level] ?? console.log;
  // Event names and status/code are enough to diagnose most mobile failures
  // without exposing request data, credentials, or customer information.
  if (details) {
    consoleMethod(`[MediQuick] ${event}`, details);
  } else {
    consoleMethod(`[MediQuick] ${event}`);
  }
}

export const logger = {
  debug: (event: string, error?: unknown, meta?: Record<string, unknown>) =>
    write('debug', event, error, meta),
  info: (event: string, error?: unknown, meta?: Record<string, unknown>) =>
    write('info', event, error, meta),
  warn: (event: string, error?: unknown, meta?: Record<string, unknown>) =>
    write('warn', event, error, meta),
  error: (event: string, error?: unknown, meta?: Record<string, unknown>) =>
    write('error', event, error, meta),
};
