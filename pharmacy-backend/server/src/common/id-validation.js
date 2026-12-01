const { BadRequestException } = require('@nestjs/common');

const POSTGRES_MAX_INT = 2147483647;
const STRICT_POSITIVE_INT_PATTERN = /^[1-9]\d*$/;

/**
 * Parses and validates a route/service ID as a strict positive PostgreSQL integer.
 * Rejects NaN, undefined, null, empty strings, whitespace, negative numbers,
 * zero, decimals, non-numeric strings, and out-of-range integers with HTTP 400.
 */
function parsePositiveIntId(rawValue, label = 'ID') {
  if (rawValue === undefined || rawValue === null) {
    throw new BadRequestException(`Invalid ${label}: must be a positive integer`);
  }

  if (typeof rawValue === 'number') {
    if (!Number.isSafeInteger(rawValue) || rawValue <= 0 || rawValue > POSTGRES_MAX_INT) {
      throw new BadRequestException(`Invalid ${label}: must be a positive integer`);
    }
    return rawValue;
  }

  if (typeof rawValue === 'string') {
    const trimmed = rawValue.trim();
    if (!trimmed || !STRICT_POSITIVE_INT_PATTERN.test(trimmed)) {
      throw new BadRequestException(`Invalid ${label}: must be a positive integer`);
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed > POSTGRES_MAX_INT) {
      throw new BadRequestException(`Invalid ${label}: must be a positive integer`);
    }
    return parsed;
  }

  throw new BadRequestException(`Invalid ${label}: must be a positive integer`);
}

function isPositiveIntId(rawValue) {
  try {
    parsePositiveIntId(rawValue);
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  POSTGRES_MAX_INT,
  parsePositiveIntId,
  isPositiveIntId,
};
