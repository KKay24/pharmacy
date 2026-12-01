const { Catch, HttpException } = require('@nestjs/common');

const PG_INVALID_INPUT_CODES = new Set(['22P02', '22003', '22007', '22001']);
const PG_CONFLICT_CODES = new Set(['23505']);
const PG_FOREIGN_KEY_CODES = new Set(['23503']);

function extractDatabaseCode(exception) {
  return exception?.parent?.code || exception?.original?.code || exception?.code || null;
}

function logStructuredException({ statusCode, req, exception, dbCode }) {
  const payload = {
    event: 'api_exception',
    statusCode,
    method: req?.method || null,
    path: req?.path || req?.originalUrl?.split('?')[0] || null,
    errorName: exception?.name || 'Error',
    dbCode: dbCode || null,
    timestamp: new Date().toISOString(),
  };
  if (statusCode >= 500) {
    console.error(JSON.stringify(payload));
  } else if (statusCode >= 400 && dbCode) {
    console.warn(JSON.stringify(payload));
  }
}

class GlobalHttpExceptionFilter {
  catch(exception, host) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse();
    const req = ctx.getRequest();

    if (res.headersSent) {
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      if (status >= 500) {
        logStructuredException({ statusCode: status, req, exception });
      }
      if (typeof body === 'string') {
        return res.status(status).json({
          statusCode: status,
          message: body,
        });
      }
      return res.status(status).json(body);
    }

    const dbCode = extractDatabaseCode(exception);
    const errorName = exception?.name || '';

    if (errorName === 'SequelizeUniqueConstraintError' || PG_CONFLICT_CODES.has(dbCode)) {
      logStructuredException({ statusCode: 409, req, exception, dbCode });
      return res.status(409).json({
        statusCode: 409,
        error: 'Conflict',
        message: 'A conflicting record already exists.',
      });
    }

    if (
      errorName === 'SequelizeValidationError'
      || PG_INVALID_INPUT_CODES.has(dbCode)
      || PG_FOREIGN_KEY_CODES.has(dbCode)
    ) {
      logStructuredException({ statusCode: 400, req, exception, dbCode });
      return res.status(400).json({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Invalid request input.',
      });
    }

    logStructuredException({ statusCode: 500, req, exception, dbCode });
    return res.status(500).json({
      statusCode: 500,
      error: 'Internal Server Error',
      message: 'An unexpected error occurred while processing the request.',
    });
  }
}

Catch()(GlobalHttpExceptionFilter);

module.exports = GlobalHttpExceptionFilter;
