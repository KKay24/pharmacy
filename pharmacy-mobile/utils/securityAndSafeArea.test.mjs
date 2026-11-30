import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ERROR_MESSAGES,
  resolveMobileErrorMessage,
  sanitizeMobileErrorMessage,
} from './errorMessages.ts';
import { isSensitiveLogKey, logger, safeErrorDetails, sanitizeLogMeta } from './logger.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(__dirname, '..');

function collectTsFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      results.push(...collectTsFiles(fullPath));
    } else if (/\.(ts|tsx)$/.test(entry)) {
      results.push(fullPath);
    }
  }
  return results;
}

describe('error sanitization and classification', () => {
  test('sanitizeMobileErrorMessage rejects URLs, hostnames, ports, SQL, stack traces, and env vars', () => {
    const unsafeSamples = [
      'Connection error. Backend not reachable at https://pharmacy-backend-5bcl.onrender.com.',
      'Failed to reach mediquick.online',
      'connect ECONNREFUSED 127.0.0.1:5001',
      'Cannot connect to 10.0.2.2:5001',
      'GET /api/auth/login failed',
      'SequelizeDatabaseError: relation "Orders" does not exist',
      'Error at AuthService.login (/Users/dev/server/src/auth.js:42)',
      'EXPO_PUBLIC_API_URL is required outside development.',
      'Missing JWT_SECRET or DATABASE_URL',
      'Invalid bearer token in Authorization header',
      'Request failed on server:8080',
    ];

    for (const sample of unsafeSamples) {
      assert.equal(
        sanitizeMobileErrorMessage(sample),
        null,
        `Expected unsafe message to be blocked: ${sample}`
      );
    }
  });

  test('sanitizeMobileErrorMessage preserves safe business validation messages', () => {
    const safeSamples = [
      'Insufficient stock for Amoxicillin 500mg.',
      'This product is unavailable.',
      'Prescription not found with reference RX-123456',
      'Please enter a valid phone number.',
    ];

    for (const sample of safeSamples) {
      assert.equal(sanitizeMobileErrorMessage(sample), sample);
    }
  });

  test('resolveMobileErrorMessage classifies network, timeout, auth, 404, 429, 5xx, and APP_CONFIG safely', () => {
    assert.equal(
      resolveMobileErrorMessage({ code: 'ERR_NETWORK', message: 'Network Error' }),
      ERROR_MESSAGES.BACKEND_UNAVAILABLE
    );
    assert.equal(
      resolveMobileErrorMessage({ code: 'ECONNABORTED', message: 'timeout of 45000ms exceeded' }),
      ERROR_MESSAGES.TIMEOUT
    );
    assert.equal(
      resolveMobileErrorMessage({ response: { status: 401 } }, { context: 'login' }),
      'Invalid username or password.'
    );
    assert.equal(
      resolveMobileErrorMessage({ response: { status: 401 } }),
      ERROR_MESSAGES.SESSION_EXPIRED
    );
    assert.equal(
      resolveMobileErrorMessage({ response: { status: 403 } }),
      ERROR_MESSAGES.PERMISSION_DENIED
    );
    assert.equal(
      resolveMobileErrorMessage({ response: { status: 429 } }),
      ERROR_MESSAGES.RATE_LIMITED
    );
    assert.equal(
      resolveMobileErrorMessage({ response: { status: 503 } }),
      ERROR_MESSAGES.BACKEND_UNAVAILABLE
    );
    assert.equal(
      resolveMobileErrorMessage({ response: { status: 500, data: { message: 'SQL syntax error' } } }),
      ERROR_MESSAGES.SERVER_ERROR
    );
    assert.equal(
      resolveMobileErrorMessage({ response: { status: 404, data: { error: 'Not Found' } } }),
      ERROR_MESSAGES.NOT_FOUND
    );
    assert.equal(
      resolveMobileErrorMessage({
        response: { status: 404, data: { message: 'Prescription not found with reference RX-999' } },
      }),
      'Prescription not found with reference RX-999'
    );
    assert.equal(
      resolveMobileErrorMessage({ code: 'APP_CONFIG' }, { context: 'login' }),
      ERROR_MESSAGES.LOGIN_UNAVAILABLE
    );
    assert.equal(
      resolveMobileErrorMessage({ code: 'APP_CONFIG' }),
      ERROR_MESSAGES.SERVICE_UNAVAILABLE
    );
  });
});

describe('production-safe logger', () => {
  test('redacts sensitive metadata keys, URLs, and tokens and strips Axios internals', () => {
    assert.equal(isSensitiveLogKey('authorization'), true);
    assert.equal(isSensitiveLogKey('patientName'), true);
    assert.equal(isSensitiveLogKey('baseURL'), true);
    assert.equal(isSensitiveLogKey('screen'), false);

    const meta = sanitizeLogMeta({
      screen: 'pos',
      token: 'eyJhbGciOiJIUzI1NiJ9.payload.sig',
      patientPhone: '+260977000000',
      endpoint: 'https://pharmacy-backend-5bcl.onrender.com/api/sales',
      retryCount: 2,
    });
    assert.deepEqual(meta, {
      screen: 'pos',
      token: '[REDACTED]',
      patientPhone: '[REDACTED]',
      endpoint: '[REDACTED]',
      retryCount: 2,
    });

    const details = safeErrorDetails({
      code: 'ERR_BAD_REQUEST',
      config: { baseURL: 'https://pharmacy-backend-5bcl.onrender.com', headers: { Authorization: 'Bearer secret' } },
      response: { status: 400, data: { patientName: 'Secret' } },
    });
    assert.deepEqual(details, { code: 'ERR_BAD_REQUEST', status: 400 });
  });

  test('logger does not emit to console when __DEV__ is false/undefined', () => {
    const originalError = console.error;
    let called = false;
    console.error = () => {
      called = true;
    };
    try {
      logger.error('Should remain silent in non-dev', new Error('test'));
      assert.equal(called, false);
    } finally {
      console.error = originalError;
    }
  });
});

describe('static security and safe-area regression checks', () => {
  test('no raw backend URLs, raw fetch calls, or unguarded console logs leak in mobile UI', () => {
    const modalSource = readFileSync(join(mobileRoot, 'app', 'modal.tsx'), 'utf8');
    const loginSource = readFileSync(join(mobileRoot, 'app', '(auth)', 'login.tsx'), 'utf8');
    const profileSource = readFileSync(join(mobileRoot, 'app', '(tabs)', 'profile.tsx'), 'utf8');
    const contactSource = readFileSync(join(mobileRoot, 'app', 'contact.tsx'), 'utf8');

    assert.equal(modalSource.includes('API_URL'), false);
    assert.equal(modalSource.includes('Connected Backend'), false);
    assert.equal(loginSource.includes('API_URL'), false);
    assert.equal(loginSource.includes('Backend not reachable'), false);
    assert.equal(profileSource.includes('API_URL'), false);
    assert.equal(profileSource.includes('Connected API Server'), false);
    assert.equal(contactSource.includes('fetch('), false);
    assert.equal(contactSource.includes('API_BASE_URL'), false);
    assert.equal(existsSync(join(mobileRoot, 'components', 'EditScreenInfo.tsx')), false);

    const tsFiles = [
      ...collectTsFiles(join(mobileRoot, 'app')),
      ...collectTsFiles(join(mobileRoot, 'components')),
      ...collectTsFiles(join(mobileRoot, 'api')),
      ...collectTsFiles(join(mobileRoot, 'context')),
      ...collectTsFiles(join(mobileRoot, 'utils')),
    ];

    for (const file of tsFiles) {
      if (file.endsWith(join('utils', 'logger.ts'))) continue;
      const content = readFileSync(file, 'utf8');
      assert.equal(
        /\bconsole\.(log|error|warn|debug|info)\b/.test(content),
        false,
        `Unexpected direct console call in ${file}`
      );
    }
  });

  test('tab screens use TAB_SCREEN_EDGES to prevent double bottom safe-area padding', () => {
    for (const tabFile of ['cart.tsx', 'operations.tsx', 'prescriptions.tsx']) {
      const source = readFileSync(join(mobileRoot, 'app', '(tabs)', tabFile), 'utf8');
      assert.equal(
        source.includes('edges={TAB_SCREEN_EDGES}'),
        true,
        `Expected ${tabFile} to use TAB_SCREEN_EDGES`
      );
    }
  });
});
