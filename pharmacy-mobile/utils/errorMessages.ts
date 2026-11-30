export const ERROR_MESSAGES = {
  BACKEND_UNAVAILABLE: 'Unable to connect. Check your internet connection and try again.',
  SERVER_ERROR: 'Something went wrong on our server. Please try again later.',
  OFFLINE: "It looks like you're offline. Check your internet connection and try again.",
  TIMEOUT: 'The request took too long. Please try again.',
  SESSION_EXPIRED: 'Your session has expired for your security. Please sign in again to continue.',
  PERMISSION_DENIED: "You don't have permission to view this. Please contact your administrator for access.",
  RATE_LIMITED: 'Too many requests. Please wait a moment and try again.',
  NOT_FOUND: 'The requested information is no longer available.',
  CONFLICT: 'This item was changed elsewhere. Refresh and try again.',
  REQUEST_FAILED: 'We could not complete that request. Please try again.',
  LOGIN_UNAVAILABLE: 'Login is temporarily unavailable. Please try again shortly.',
  SERVICE_UNAVAILABLE: 'MediQuick services are temporarily unavailable. Please try again shortly.',
  UPLOAD_FAILED: "We couldn't upload your prescription. Please check the file size and try again.",
} as const;

export type ErrorContext = 'general' | 'login' | 'prescription-upload' | 'contact';

interface ApiErrorPayload {
  message?: string | string[];
  error?: string;
}

interface HttpLikeError {
  code?: string;
  message?: string;
  userMessage?: string;
  config?: { url?: string };
  response?: {
    status?: number;
    data?: ApiErrorPayload | string | null;
  };
}

const OFFLINE_PATTERN = /offline|no internet|internet connection appears to be offline|enetunreach/i;
const TIMEOUT_PATTERN = /timeout|econnaborted|etimedout/i;
const NETWORK_PATTERN = /network error|err_network|econnrefused|failed to fetch|unable to reach|enotfound/i;
const TECHNICAL_PATTERN =
  /(?:https?:\/\/|\b(?:localhost|0\.0\.0\.0|127\.0\.0\.1|onrender)\b|\b(?:\d{1,3}\.){3}\d{1,3}\b|\b[a-z0-9.-]+\.(?:com|net|org|io|online|app|dev|cloud|co|zm|local|internal)\b(?::\d{2,5})?|\b[a-z0-9.-]+:\d{2,5}\b|\bport\s+\d+\b|\b(?:get|post|put|patch|delete)\s+\/|\/api\/|\b(?:sql|sequelize|postgres(?:ql)?|sqlite|mysql|mongodb|database|relation\s+"|column\s+")\b|\b(?:stack|traceback|at\s+\w+\s*\()|\b(?:jwt|bearer|token|authorization|axios|config)\b|\b(?:process\.env|expo_public_\w*|database_url|jwt_secret|api_url|api_base_url)\b|\b(?:enoent|econn|err_)\w*\b|(?:[A-Za-z]:\\|\/Users\/|\/var\/|\/src\/))/i;
const SAFE_BUSINESS_MESSAGE = /^[\w\s.,;:!?'’()\-/%+#&]{3,220}$/u;
const GENERIC_HTTP_STATUS_LABEL = /^(?:not found|bad request|internal server error|unauthorized|forbidden|conflict|too many requests)$/i;

function extractPayloadMessage(data?: ApiErrorPayload | string | null): string {
  if (!data) return '';
  if (typeof data === 'string') return data.trim();
  if (Array.isArray(data.message)) {
    return data.message.filter(Boolean).join(', ').trim();
  }
  const raw = data.message || data.error || '';
  return typeof raw === 'string' ? raw.trim() : '';
}

/** Returns a short business message only when it cannot reveal implementation details. */
export function sanitizeMobileErrorMessage(message: string | undefined | null): string | null {
  if (!message) return null;
  const normalized = message.replace(/\s+/g, ' ').trim();
  if (!normalized || TECHNICAL_PATTERN.test(normalized) || !SAFE_BUSINESS_MESSAGE.test(normalized)) {
    return null;
  }
  return normalized;
}

function isWebNavigatorOffline(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.onLine === 'boolean' &&
    navigator.onLine === false
  );
}

export function resolveMobileErrorMessage(
  error: unknown,
  options: { context?: ErrorContext; fallback?: string } = {}
): string {
  const err = (error && typeof error === 'object' ? error : {}) as HttpLikeError;
  const url = String(err.config?.url || '');
  const context: ErrorContext =
    options.context ||
    (url.includes('/auth/login')
      ? 'login'
      : url.includes('/prescriptions/upload')
        ? 'prescription-upload'
        : 'general');

  if (err.code === 'APP_CONFIG') {
    return context === 'login'
      ? ERROR_MESSAGES.LOGIN_UNAVAILABLE
      : ERROR_MESSAGES.SERVICE_UNAVAILABLE;
  }

  const status = err.response?.status;
  const payloadMessage = sanitizeMobileErrorMessage(extractPayloadMessage(err.response?.data));

  if (typeof status === 'number') {
    if (status === 401) {
      return context === 'login'
        ? 'Invalid username or password.'
        : ERROR_MESSAGES.SESSION_EXPIRED;
    }

    if (status === 403) {
      return ERROR_MESSAGES.PERMISSION_DENIED;
    }

    if (status === 502 || status === 503 || status === 504) {
      return ERROR_MESSAGES.BACKEND_UNAVAILABLE;
    }

    if (status >= 500 && status < 600) {
      return ERROR_MESSAGES.SERVER_ERROR;
    }

    if (status === 429) return ERROR_MESSAGES.RATE_LIMITED;
    if (status === 404) {
      return payloadMessage && !GENERIC_HTTP_STATUS_LABEL.test(payloadMessage)
        ? payloadMessage
        : ERROR_MESSAGES.NOT_FOUND;
    }
    if (status === 409) return payloadMessage || ERROR_MESSAGES.CONFLICT;

    if (context === 'prescription-upload') {
      if (status === 413 || /file|size|upload|image|payload too large/i.test(payloadMessage || '')) {
        return ERROR_MESSAGES.UPLOAD_FAILED;
      }
      return payloadMessage || ERROR_MESSAGES.UPLOAD_FAILED;
    }

    if (status === 400 || status === 422) {
      return payloadMessage || options.fallback || ERROR_MESSAGES.REQUEST_FAILED;
    }

    return payloadMessage || options.fallback || ERROR_MESSAGES.REQUEST_FAILED;
  }

  const rawMessage = typeof err.message === 'string' ? err.message.trim() : '';

  if (isWebNavigatorOffline() || OFFLINE_PATTERN.test(rawMessage)) {
    return ERROR_MESSAGES.OFFLINE;
  }

  if (TIMEOUT_PATTERN.test(rawMessage) || err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') {
    return ERROR_MESSAGES.TIMEOUT;
  }

  if (err.code === 'ERR_NETWORK' || NETWORK_PATTERN.test(rawMessage)) {
    return ERROR_MESSAGES.BACKEND_UNAVAILABLE;
  }

  const existingUserMessage = sanitizeMobileErrorMessage(err.userMessage);
  if (existingUserMessage) {
    return existingUserMessage;
  }

  if (context === 'prescription-upload') {
    return sanitizeMobileErrorMessage(rawMessage) || ERROR_MESSAGES.UPLOAD_FAILED;
  }

  return sanitizeMobileErrorMessage(rawMessage) || options.fallback || ERROR_MESSAGES.REQUEST_FAILED;
}
