const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} = require('@nestjs/common');

const PRESCRIPTION_MAX_FILE_BYTES = 5 * 1024 * 1024;

const MIME_EXTENSION_MAP = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'application/pdf': 'pdf',
};

function hasValidMagicBytes(mimeType, buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) {
    return false;
  }
  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buffer.length >= 8
      && buffer[0] === 0x89
      && buffer[1] === 0x50
      && buffer[2] === 0x4e
      && buffer[3] === 0x47
      && buffer[4] === 0x0d
      && buffer[5] === 0x0a
      && buffer[6] === 0x1a
      && buffer[7] === 0x0a
    );
  }
  if (mimeType === 'application/pdf') {
    return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  return false;
}

/**
 * Validates a Base64 data URI prescription upload and decodes it into a Buffer.
 * Rejects unsupported MIME types, invalid Base64, spoofed magic bytes, and files > 5 MB.
 */
function parseAndValidatePrescriptionFile(fileData) {
  if (!fileData) return null;
  if (typeof fileData !== 'string') {
    throw new BadRequestException('Prescription file must be a supported image or PDF');
  }

  const headerMatch = fileData
    .trim()
    .match(/^data:(image\/(?:jpe?g|png)|application\/pdf);base64,([\s\S]+)$/i);
  if (!headerMatch) {
    throw new BadRequestException('Prescription file must be a PNG, JPEG, or PDF under 5 MB');
  }

  const rawMime = headerMatch[1].toLowerCase();
  const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  const encoded = headerMatch[2].replace(/\s+/g, '');
  if (!encoded || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new BadRequestException('Prescription file must be a PNG, JPEG, or PDF under 5 MB');
  }

  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  const decodedSize = Math.floor((encoded.length * 3) / 4) - padding;
  if (decodedSize <= 0 || decodedSize > PRESCRIPTION_MAX_FILE_BYTES) {
    throw new BadRequestException('Prescription file must be a PNG, JPEG, or PDF under 5 MB');
  }

  const buffer = Buffer.from(encoded, 'base64');
  if (buffer.length <= 0 || buffer.length > PRESCRIPTION_MAX_FILE_BYTES) {
    throw new BadRequestException('Prescription file must be a PNG, JPEG, or PDF under 5 MB');
  }

  if (!hasValidMagicBytes(mimeType, buffer)) {
    throw new BadRequestException('Prescription file content does not match a valid PNG, JPEG, or PDF');
  }

  return {
    mimeType,
    extension: MIME_EXTENSION_MAP[mimeType],
    buffer,
    sizeBytes: buffer.length,
  };
}

function buildStorageKey(extension, now = new Date()) {
  const year = String(now.getUTCFullYear());
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  const id = crypto.randomUUID();
  return `prescriptions/${year}/${month}/${id}.${extension}`;
}

function assertSafeStorageKey(key) {
  if (
    typeof key !== 'string'
    || !/^prescriptions\/\d{4}\/\d{2}\/[A-Za-z0-9-]+\.(?:jpg|png|pdf)$/.test(key)
  ) {
    throw new BadRequestException('Invalid prescription document key');
  }
  return key;
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function encodeS3Path(objectPath) {
  return objectPath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function signS3Request({
  method,
  url,
  region,
  accessKeyId,
  secretAccessKey,
  payloadHash,
  contentType,
  now = new Date(),
}) {
  const parsedUrl = new URL(url);
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const service = 's3';

  const canonicalHeadersMap = {
    host: parsedUrl.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (contentType) {
    canonicalHeadersMap['content-type'] = contentType;
  }

  const sortedHeaderKeys = Object.keys(canonicalHeadersMap).sort();
  const canonicalHeaders = sortedHeaderKeys
    .map((key) => `${key}:${canonicalHeadersMap[key].trim()}\n`)
    .join('');
  const signedHeaders = sortedHeaderKeys.join(';');

  const canonicalRequest = [
    method,
    parsedUrl.pathname,
    parsedUrl.searchParams.toString(),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const headers = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (contentType) {
    headers['Content-Type'] = contentType;
  }
  return headers;
}

function resolveS3Config(env = process.env) {
  const endpoint =
    env.PRESCRIPTION_STORAGE_ENDPOINT
    || (env.R2_ACCOUNT_ID ? `https://${env.R2_ACCOUNT_ID.trim()}.r2.cloudflarestorage.com` : '');
  const bucket = env.PRESCRIPTION_STORAGE_BUCKET || env.R2_BUCKET_NAME || '';
  const accessKeyId = env.PRESCRIPTION_STORAGE_ACCESS_KEY_ID || env.R2_ACCESS_KEY_ID || '';
  const secretAccessKey =
    env.PRESCRIPTION_STORAGE_SECRET_ACCESS_KEY || env.R2_SECRET_ACCESS_KEY || '';
  const region = env.PRESCRIPTION_STORAGE_REGION || env.R2_REGION || 'auto';

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    return null;
  }

  return {
    endpoint: endpoint.replace(/\/+$/, ''),
    bucket: bucket.trim(),
    accessKeyId: accessKeyId.trim(),
    secretAccessKey: secretAccessKey.trim(),
    region: region.trim() || 'auto',
  };
}

function resolveSupabaseConfig(env = process.env) {
  const url = env.SUPABASE_URL || '';
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  const bucket = env.SUPABASE_PRESCRIPTION_BUCKET || 'prescriptions';
  if (!url || !serviceRoleKey) {
    return null;
  }
  return {
    url: url.replace(/\/+$/, ''),
    serviceRoleKey: serviceRoleKey.trim(),
    bucket: bucket.trim() || 'prescriptions',
  };
}

function resolveLocalStorageDir(env = process.env) {
  if (env.PRESCRIPTION_LOCAL_STORAGE_DIR) {
    return path.resolve(env.PRESCRIPTION_LOCAL_STORAGE_DIR);
  }
  return path.resolve(__dirname, '..', '..', 'private-storage');
}

function resolveStorageProvider(env = process.env) {
  const explicit = String(env.PRESCRIPTION_STORAGE_PROVIDER || '').trim().toLowerCase();
  if (explicit) {
    if (['r2', 's3', 'supabase', 'local'].includes(explicit)) {
      return explicit;
    }
    throw new InternalServerErrorException('Invalid prescription storage provider configuration');
  }

  if (resolveS3Config(env)) return 'r2';
  if (resolveSupabaseConfig(env)) return 'supabase';
  if (env.NODE_ENV !== 'production' || env.PRESCRIPTION_LOCAL_STORAGE_DIR) {
    return 'local';
  }
  return null;
}

async function putS3Object(key, buffer, mimeType, env, fetchImpl) {
  const cfg = resolveS3Config(env);
  if (!cfg) {
    throw new ServiceUnavailableException('Prescription document storage is not configured');
  }
  const url = `${cfg.endpoint}/${encodeURIComponent(cfg.bucket)}/${encodeS3Path(key)}`;
  const headers = signS3Request({
    method: 'PUT',
    url,
    region: cfg.region,
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    payloadHash: sha256Hex(buffer),
    contentType: mimeType,
  });

  const res = await fetchImpl(url, {
    method: 'PUT',
    headers,
    body: buffer,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    throw new ServiceUnavailableException('Unable to store prescription document');
  }
}

async function getS3Object(key, env, fetchImpl) {
  const cfg = resolveS3Config(env);
  if (!cfg) {
    throw new ServiceUnavailableException('Prescription document storage is not configured');
  }
  const url = `${cfg.endpoint}/${encodeURIComponent(cfg.bucket)}/${encodeS3Path(key)}`;
  const headers = signS3Request({
    method: 'GET',
    url,
    region: cfg.region,
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    payloadHash: sha256Hex(''),
  });

  const res = await fetchImpl(url, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    throw new ServiceUnavailableException('Unable to retrieve prescription document');
  }
  return Buffer.from(await res.arrayBuffer());
}

async function deleteS3Object(key, env, fetchImpl) {
  const cfg = resolveS3Config(env);
  if (!cfg) return;
  const url = `${cfg.endpoint}/${encodeURIComponent(cfg.bucket)}/${encodeS3Path(key)}`;
  const headers = signS3Request({
    method: 'DELETE',
    url,
    region: cfg.region,
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    payloadHash: sha256Hex(''),
  });
  await fetchImpl(url, {
    method: 'DELETE',
    headers,
    signal: AbortSignal.timeout(10000),
  });
}

async function putSupabaseObject(key, buffer, mimeType, env, fetchImpl) {
  const cfg = resolveSupabaseConfig(env);
  if (!cfg) {
    throw new ServiceUnavailableException('Prescription document storage is not configured');
  }
  const url = `${cfg.url}/storage/v1/object/${encodeURIComponent(cfg.bucket)}/${encodeS3Path(key)}`;
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.serviceRoleKey}`,
      apikey: cfg.serviceRoleKey,
      'Content-Type': mimeType,
      'x-upsert': 'false',
    },
    body: buffer,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    throw new ServiceUnavailableException('Unable to store prescription document');
  }
}

async function getSupabaseObject(key, env, fetchImpl) {
  const cfg = resolveSupabaseConfig(env);
  if (!cfg) {
    throw new ServiceUnavailableException('Prescription document storage is not configured');
  }
  const url = `${cfg.url}/storage/v1/object/authenticated/${encodeURIComponent(cfg.bucket)}/${encodeS3Path(key)}`;
  const res = await fetchImpl(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${cfg.serviceRoleKey}`,
      apikey: cfg.serviceRoleKey,
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    throw new ServiceUnavailableException('Unable to retrieve prescription document');
  }
  return Buffer.from(await res.arrayBuffer());
}

async function deleteSupabaseObject(key, env, fetchImpl) {
  const cfg = resolveSupabaseConfig(env);
  if (!cfg) return;
  const url = `${cfg.url}/storage/v1/object/${encodeURIComponent(cfg.bucket)}/${encodeS3Path(key)}`;
  await fetchImpl(url, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${cfg.serviceRoleKey}`,
      apikey: cfg.serviceRoleKey,
    },
    signal: AbortSignal.timeout(10000),
  });
}

function resolveLocalFilePath(baseDir, key) {
  const safeKey = assertSafeStorageKey(key);
  const fullPath = path.resolve(baseDir, safeKey);
  if (!fullPath.startsWith(baseDir + path.sep)) {
    throw new BadRequestException('Invalid prescription document path');
  }
  return fullPath;
}

async function putLocalObject(key, buffer, env) {
  const baseDir = resolveLocalStorageDir(env);
  const fullPath = resolveLocalFilePath(baseDir, key);
  await fs.mkdir(path.dirname(fullPath), { recursive: true, mode: 0o700 });
  await fs.writeFile(fullPath, buffer, { mode: 0o600 });
}

async function getLocalObject(key, env) {
  const baseDir = resolveLocalStorageDir(env);
  const fullPath = resolveLocalFilePath(baseDir, key);
  return fs.readFile(fullPath);
}

async function deleteLocalObject(key, env) {
  const baseDir = resolveLocalStorageDir(env);
  const fullPath = resolveLocalFilePath(baseDir, key);
  await fs.rm(fullPath, { force: true });
}

class PrescriptionStorageService {
  constructor({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
    this.env = env;
    this.fetchImpl = fetchImpl;
  }

  getActiveProvider() {
    return resolveStorageProvider(this.env);
  }

  async uploadDocument(fileData) {
    const parsed = parseAndValidatePrescriptionFile(fileData);
    if (!parsed) return null;

    const provider = this.getActiveProvider();
    if (!provider) {
      console.error(JSON.stringify({
        event: 'prescription_storage_unconfigured',
        nodeEnv: this.env.NODE_ENV || null,
      }));
      throw new ServiceUnavailableException(
        'Prescription document storage is not configured. Please contact pharmacy support.'
      );
    }

    const key = buildStorageKey(parsed.extension);
    try {
      if (provider === 'r2' || provider === 's3') {
        await putS3Object(key, parsed.buffer, parsed.mimeType, this.env, this.fetchImpl);
      } else if (provider === 'supabase') {
        await putSupabaseObject(key, parsed.buffer, parsed.mimeType, this.env, this.fetchImpl);
      } else if (provider === 'local') {
        await putLocalObject(key, parsed.buffer, this.env);
      } else {
        throw new ServiceUnavailableException('Unsupported prescription document storage provider');
      }
    } catch (error) {
      if (error instanceof ServiceUnavailableException || error instanceof BadRequestException) {
        throw error;
      }
      console.error(JSON.stringify({
        event: 'prescription_storage_upload_failed',
        provider,
        errorName: error?.name || 'Error',
      }));
      throw new ServiceUnavailableException('Unable to store prescription document right now');
    }

    return {
      provider,
      key,
      mimeType: parsed.mimeType,
      sizeBytes: parsed.sizeBytes,
    };
  }

  async fetchDocument({ provider, key, mimeType }) {
    const safeKey = assertSafeStorageKey(key);
    let buffer;
    try {
      if (provider === 'r2' || provider === 's3') {
        buffer = await getS3Object(safeKey, this.env, this.fetchImpl);
      } else if (provider === 'supabase') {
        buffer = await getSupabaseObject(safeKey, this.env, this.fetchImpl);
      } else if (provider === 'local') {
        buffer = await getLocalObject(safeKey, this.env);
      } else {
        throw new ServiceUnavailableException('Unsupported prescription document storage provider');
      }
    } catch (error) {
      if (error instanceof ServiceUnavailableException || error instanceof BadRequestException) {
        throw error;
      }
      console.error(JSON.stringify({
        event: 'prescription_storage_fetch_failed',
        provider,
        errorName: error?.name || 'Error',
      }));
      throw new ServiceUnavailableException('Unable to retrieve prescription document right now');
    }

    const resolvedMime = mimeType || 'application/octet-stream';
    return {
      buffer,
      mimeType: resolvedMime,
      sizeBytes: buffer.length,
      dataUri: `data:${resolvedMime};base64,${buffer.toString('base64')}`,
    };
  }

  async deleteDocument({ provider, key }) {
    if (!provider || !key) return;
    try {
      const safeKey = assertSafeStorageKey(key);
      if (provider === 'r2' || provider === 's3') {
        await deleteS3Object(safeKey, this.env, this.fetchImpl);
      } else if (provider === 'supabase') {
        await deleteSupabaseObject(safeKey, this.env, this.fetchImpl);
      } else if (provider === 'local') {
        await deleteLocalObject(safeKey, this.env);
      }
    } catch (error) {
      console.warn(JSON.stringify({
        event: 'prescription_storage_cleanup_failed',
        provider,
        errorName: error?.name || 'Error',
      }));
    }
  }

  /**
   * Resolves a prescription document from either external private storage (new records)
   * or legacy Base64 imagePath (pre-migration records) without ever exposing public URLs.
   */
  async resolvePrescriptionDocument(prescription) {
    if (prescription.documentStorageProvider && prescription.documentStorageKey) {
      const fetched = await this.fetchDocument({
        provider: prescription.documentStorageProvider,
        key: prescription.documentStorageKey,
        mimeType: prescription.documentMimeType,
      });
      return {
        imagePath: fetched.dataUri,
        buffer: fetched.buffer,
        mimeType: fetched.mimeType,
        sizeBytes: fetched.sizeBytes,
        storageProvider: prescription.documentStorageProvider,
      };
    }

    if (typeof prescription.imagePath === 'string' && prescription.imagePath.startsWith('data:')) {
      const match = prescription.imagePath.match(/^data:([^;]+);base64,([\s\S]+)$/i);
      const mimeType = match ? match[1].toLowerCase() : 'application/octet-stream';
      const buffer = match ? Buffer.from(match[2].replace(/\s+/g, ''), 'base64') : null;
      return {
        imagePath: prescription.imagePath,
        buffer,
        mimeType,
        sizeBytes: buffer ? buffer.length : 0,
        storageProvider: 'legacy-inline',
      };
    }

    return null;
  }
}

function sendPrescriptionDocumentResponse(prescription, resolved, { format, res } = {}) {
  if (res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
  }

  if (String(format || '').toLowerCase() === 'binary') {
    if (!resolved || !Buffer.isBuffer(resolved.buffer)) {
      throw new NotFoundException('Prescription document not found');
    }
    const ext = MIME_EXTENSION_MAP[resolved.mimeType] || 'bin';
    const safeRef = String(prescription.prescriptionNumber || prescription.id)
      .replace(/[^A-Za-z0-9_-]/g, '');
    if (res) {
      res.setHeader('Content-Type', resolved.mimeType);
      res.setHeader('Content-Length', String(resolved.buffer.length));
      res.setHeader('Content-Disposition', `inline; filename="${safeRef || 'prescription'}.${ext}"`);
      return res.status(200).send(resolved.buffer);
    }
    return resolved.buffer;
  }

  const payload = {
    id: prescription.id,
    prescriptionNumber: prescription.prescriptionNumber,
    imagePath: resolved ? resolved.imagePath : null,
    mimeType: resolved ? resolved.mimeType : null,
    sizeBytes: resolved ? resolved.sizeBytes : 0,
  };
  if (res) {
    return res.status(200).json(payload);
  }
  return payload;
}

Injectable()(PrescriptionStorageService);

module.exports = {
  PRESCRIPTION_MAX_FILE_BYTES,
  PrescriptionStorageService,
  parseAndValidatePrescriptionFile,
  hasValidMagicBytes,
  buildStorageKey,
  assertSafeStorageKey,
  resolveStorageProvider,
  sendPrescriptionDocumentResponse,
  signS3Request,
};
