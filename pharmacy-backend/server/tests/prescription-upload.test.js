const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, existsSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const tempDirectory = mkdtempSync(join(tmpdir(), 'mediquick-rx-upload-test-'));
const localStorageDir = join(tempDirectory, 'rx-private-storage');

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = '';
process.env.POSTGRES_URL = '';
process.env.SQLITE_STORAGE_PATH = join(tempDirectory, 'prescription-upload.sqlite');
process.env.PRESCRIPTION_LOCAL_STORAGE_DIR = localStorageDir;
process.env.ENABLE_DEMO_SEEDING = 'false';
process.env.JWT_SECRET = 'rx-upload-regression-secret-12345';

const { createApplication } = require('../src/main');
const { sequelize, User, Prescription } = require('../models');
const StoreService = require('../src/store/store.service');
const {
  PrescriptionStorageService,
  resolveStorageProvider,
} = require('../src/prescriptions/prescription-storage.service');

const TINY_JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const TINY_PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const TINY_PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF');

const TINY_JPEG_B64 = TINY_JPEG_BYTES.toString('base64');
const TINY_PNG_B64 = TINY_PNG_BYTES.toString('base64');
const TINY_PDF_B64 = TINY_PDF_BYTES.toString('base64');

let app;
let baseUrl;
let customerToken;
let otherCustomerToken;
let staffToken;

async function requestRaw(urlPath, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return res;
}

async function requestJson(urlPath, options = {}) {
  const res = await requestRaw(urlPath, options);
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, headers: res.headers, data };
}

describe('Prescription Upload, Private Storage & Access Control Suite', () => {
  before(async () => {
    assert.equal(sequelize.getDialect(), 'sqlite');
    app = await createApplication();
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address();
    baseUrl = `http://127.0.0.1:${address.port}`;

    // Initialize migrations
    await requestJson('/api/products/categories');

    const custReg = await requestJson('/api/auth/register', {
      method: 'POST',
      body: {
        username: 'rx_mobile_patient',
        name: 'Mobile Patient',
        phone: '+260966110022',
        email: 'rx.patient@example.test',
        password: 'Password123!',
      },
    });
    assert.equal(custReg.status, 201);
    customerToken = custReg.data.token;

    const otherCustReg = await requestJson('/api/auth/register', {
      method: 'POST',
      body: {
        username: 'rx_other_patient',
        name: 'Other Patient',
        phone: '+260966110088',
        email: 'rx.other@example.test',
        password: 'Password123!',
      },
    });
    assert.equal(otherCustReg.status, 201);
    otherCustomerToken = otherCustReg.data.token;

    const staffReg = await requestJson('/api/auth/register', {
      method: 'POST',
      body: {
        username: 'rx_mobile_pharmacist',
        name: 'Mobile Pharmacist',
        phone: '+260966110099',
        email: 'rx.pharmacist@example.test',
        password: 'Password123!',
      },
    });
    assert.equal(staffReg.status, 201);
    await User.update({ role: 'admin' }, { where: { id: staffReg.data.user.id } });

    const staffLogin = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { username: 'rx_mobile_pharmacist', password: 'Password123!' },
    });
    assert.equal(staffLogin.status, 200);
    staffToken = staffLogin.data.token;
  });

  after(async () => {
    if (app) await app.close();
    await sequelize.close();
    rmSync(tempDirectory, { recursive: true, force: true });
  });

  test('authenticated JPEG upload stores file in private storage (never Base64 in DB), links customer, and returns document on demand', async () => {
    const fileData = `data:image/jpeg;base64,${TINY_JPEG_B64}`;
    const uploadRes = await requestJson('/api/prescriptions/upload', {
      method: 'POST',
      token: customerToken,
      body: {
        patientName: 'Mobile Patient',
        patientPhone: '+260966110022',
        doctorName: 'Dr. Mwale',
        medications: 'Amoxicillin 500mg TDS',
        deliveryPreference: 'delivery',
        deliveryAddress: 'Plot 15, Kabulonga, Lusaka',
        notes: 'Call on arrival',
        fileData,
        fileName: 'rx_photo.jpg',
      },
    });

    assert.equal(uploadRes.status, 201);
    assert.equal(uploadRes.data.success, true);
    assert.match(uploadRes.data.prescriptionNumber, /^RX-/);

    const stored = await Prescription.findOne({
      where: { prescriptionNumber: uploadRes.data.prescriptionNumber },
    });
    assert.ok(stored);
    assert.ok(stored.customerId > 0, 'Authenticated customer should be linked');
    assert.equal(stored.imagePath, null, 'Base64 must NOT be stored inside database imagePath');
    assert.equal(stored.documentStorageProvider, 'local');
    assert.match(stored.documentStorageKey, /^prescriptions\/\d{4}\/\d{2}\/[A-Za-z0-9-]+\.jpg$/);
    assert.equal(stored.documentMimeType, 'image/jpeg');
    assert.equal(stored.documentSizeBytes, TINY_JPEG_BYTES.length);
    assert.equal(stored.deliveryAddress, 'Plot 15, Kabulonga, Lusaka');
    assert.equal(stored.status, 'Pending');
    assert.equal(existsSync(join(localStorageDir, stored.documentStorageKey)), true);

    const myRes = await requestJson('/api/prescriptions/my', { token: customerToken });
    assert.equal(myRes.status, 200);
    const entry = (myRes.data.data || []).find(
      (item) => item.prescriptionNumber === uploadRes.data.prescriptionNumber
    );
    assert.ok(entry);
    assert.equal(entry.hasDocument, true);
    assert.equal(entry.imagePath, null);
    assert.equal(entry.documentStorageKey, undefined, 'Internal storage key must not leak to customers');

    // Owning customer can fetch document with private no-store cache headers
    const docRes = await requestJson(`/api/prescriptions/my/${entry.id}/document`, {
      token: customerToken,
    });
    assert.equal(docRes.status, 200);
    assert.equal(docRes.data.imagePath, fileData);
    assert.equal(docRes.data.mimeType, 'image/jpeg');
    assert.match(String(docRes.headers.get('cache-control') || ''), /private,\s*no-store/i);
    assert.equal(docRes.headers.get('x-content-type-options'), 'nosniff');

    // Unauthenticated access is rejected (401)
    const unauthStaffDoc = await requestJson(`/api/prescriptions/${entry.id}/document`);
    assert.equal(unauthStaffDoc.status, 401);
    const unauthCustDoc = await requestJson(`/api/prescriptions/my/${entry.id}/document`);
    assert.equal(unauthCustDoc.status, 401);

    // Customer cannot call staff document endpoint (403)
    const forbiddenDoc = await requestJson(`/api/prescriptions/${entry.id}/document`, {
      token: customerToken,
    });
    assert.equal(forbiddenDoc.status, 403);

    // Different customer cannot fetch another patient's prescription document (404)
    const otherCustDoc = await requestJson(`/api/prescriptions/my/${entry.id}/document`, {
      token: otherCustomerToken,
    });
    assert.equal(otherCustDoc.status, 404);

    // Authorized staff can retrieve document in both JSON and binary stream modes
    const staffDocJson = await requestJson(`/api/prescriptions/${entry.id}/document`, {
      token: staffToken,
    });
    assert.equal(staffDocJson.status, 200);
    assert.equal(staffDocJson.data.imagePath, fileData);

    const staffDocBinary = await requestRaw(`/api/prescriptions/${entry.id}/document?format=binary`, {
      token: staffToken,
    });
    assert.equal(staffDocBinary.status, 200);
    assert.equal(staffDocBinary.headers.get('content-type'), 'image/jpeg');
    assert.match(String(staffDocBinary.headers.get('cache-control') || ''), /private,\s*no-store/i);
    const binaryBuf = Buffer.from(await staffDocBinary.arrayBuffer());
    assert.deepEqual(binaryBuf, TINY_JPEG_BYTES);
  });

  test('walk-in patient payload (customerId=null, local Zambian phone, pickup) is validated and stored cleanly', async () => {
    const res = await requestJson('/api/prescriptions/upload', {
      method: 'POST',
      body: {
        patientName: 'mufwakabanze',
        doctorName: 'UTH, Lusaka',
        prescriber: 'UTH, Lusaka',
        insurance: 'Self-Pay',
        medications: 'Prescription Document Uploaded',
        patientPhone: '0970656495',
        deliveryPreference: 'pickup',
        deliveryAddress: 'Should be cleared on pickup',
        fileData: `data:image/jpeg;base64,${TINY_JPEG_B64}`,
      },
    });

    assert.equal(res.status, 201);
    const stored = await Prescription.findOne({
      where: { prescriptionNumber: res.data.prescriptionNumber },
    });
    assert.ok(stored);
    assert.equal(stored.customerId, null, 'Walk-in patients intentionally have customerId=null');
    assert.equal(stored.patientName, 'mufwakabanze');
    assert.equal(stored.patientPhone, '+260970656495');
    assert.equal(stored.doctorName, 'UTH, Lusaka');
    assert.equal(stored.prescriber, 'UTH, Lusaka');
    assert.equal(stored.deliveryPreference, 'pickup');
    assert.equal(stored.deliveryAddress, null);
    assert.equal(stored.status, 'Pending');
    assert.equal(stored.imagePath, null);
    assert.ok(stored.documentStorageKey);
  });

  test('accepts PNG, PDF, image/jpg alias, and line-wrapped base64 from mobile pickers', async () => {
    const cases = [
      {
        label: 'PNG',
        input: `data:image/png;base64,${TINY_PNG_B64}`,
        expected: `data:image/png;base64,${TINY_PNG_B64}`,
        mime: 'image/png',
      },
      {
        label: 'PDF',
        input: `data:application/pdf;base64,${TINY_PDF_B64}`,
        expected: `data:application/pdf;base64,${TINY_PDF_B64}`,
        mime: 'application/pdf',
      },
      {
        label: 'image/jpg alias + wrapped lines',
        input: `data:image/jpg;base64,${TINY_JPEG_B64.slice(0, 8)}\r\n${TINY_JPEG_B64.slice(8)}`,
        expected: `data:image/jpeg;base64,${TINY_JPEG_B64}`,
        mime: 'image/jpeg',
      },
    ];

    for (const tc of cases) {
      const res = await requestJson('/api/prescriptions/upload', {
        method: 'POST',
        body: {
          patientName: `Patient ${tc.label}`,
          patientPhone: '+260977223344',
          deliveryPreference: 'pickup',
          fileData: tc.input,
        },
      });
      assert.equal(res.status, 201, `${tc.label} should succeed`);
      const stored = await Prescription.findOne({
        where: { prescriptionNumber: res.data.prescriptionNumber },
      });
      assert.equal(stored.imagePath, null, `${tc.label} should not store Base64 in DB`);
      assert.equal(stored.documentMimeType, tc.mime);
      assert.ok(stored.documentStorageKey);

      const staffDoc = await requestJson(`/api/prescriptions/${stored.id}/document`, {
        token: staffToken,
      });
      assert.equal(staffDoc.status, 200);
      assert.equal(staffDoc.data.imagePath, tc.expected, `${tc.label} should round-trip cleanly`);
    }
  });

  test('preserves read compatibility for legacy Base64 rows without external storage keys', async () => {
    const legacyDataUri = `data:image/png;base64,${TINY_PNG_B64}`;
    const legacyRow = await Prescription.create({
      prescriptionNumber: 'RX-LEGACY-COMPAT-001',
      customerId: null,
      patientName: 'Legacy Patient',
      patientPhone: '+260977112233',
      prescriber: 'Legacy Clinic',
      medications: 'Legacy Medication',
      imagePath: legacyDataUri,
      documentStorageProvider: null,
      documentStorageKey: null,
      status: 'Pending',
      date: '2026-01-10',
    });

    const queueRes = await requestJson('/api/prescriptions', { token: staffToken });
    assert.equal(queueRes.status, 200);
    const listed = (queueRes.data.data || []).find((item) => item.id === legacyRow.id);
    assert.ok(listed);
    assert.equal(listed.hasDocument, true);
    assert.equal(listed.imagePath, null);

    const docRes = await requestJson(`/api/prescriptions/${legacyRow.id}/document`, {
      token: staffToken,
    });
    assert.equal(docRes.status, 200);
    assert.equal(docRes.data.imagePath, legacyDataUri);
  });

  test('rejects missing/invalid fields, spoofed magic bytes, unsupported MIME types, >5 MB files, and >8 MB bodies', async () => {
    const missingName = await requestJson('/api/prescriptions/upload', {
      method: 'POST',
      body: { patientPhone: '+260977000001' },
    });
    assert.equal(missingName.status, 400);

    const missingPhone = await requestJson('/api/prescriptions/upload', {
      method: 'POST',
      body: { patientName: 'No Phone' },
    });
    assert.equal(missingPhone.status, 400);

    const invalidPhone = await requestJson('/api/prescriptions/upload', {
      method: 'POST',
      body: { patientName: 'Bad Phone', patientPhone: 'not-a-phone' },
    });
    assert.equal(invalidPhone.status, 400);

    const invalidPref = await requestJson('/api/prescriptions/upload', {
      method: 'POST',
      body: {
        patientName: 'Bad Delivery Pref',
        patientPhone: '+260977000001',
        deliveryPreference: 'drone',
      },
    });
    assert.equal(invalidPref.status, 400);

    const spoofedJpeg = await requestJson('/api/prescriptions/upload', {
      method: 'POST',
      body: {
        patientName: 'Spoofed File',
        patientPhone: '+260977000002',
        fileData: `data:image/jpeg;base64,${Buffer.from('<html>not a jpeg</html>').toString('base64')}`,
      },
    });
    assert.equal(spoofedJpeg.status, 400);

    const webp = await requestJson('/api/prescriptions/upload', {
      method: 'POST',
      body: {
        patientName: 'WebP User',
        patientPhone: '+260977000002',
        fileData: `data:image/webp;base64,${TINY_PNG_B64}`,
      },
    });
    assert.equal(webp.status, 400);

    const svg = await requestJson('/api/prescriptions/upload', {
      method: 'POST',
      body: {
        patientName: 'SVG User',
        patientPhone: '+260977000003',
        fileData: `data:image/svg+xml;base64,${Buffer.from('<svg></svg>').toString('base64')}`,
      },
    });
    assert.equal(svg.status, 400);

    const over5Mb = Buffer.concat([TINY_JPEG_BYTES, Buffer.alloc(5 * 1024 * 1024 + 1024, 0x41)]).toString('base64');
    const res400 = await requestJson('/api/prescriptions/upload', {
      method: 'POST',
      body: {
        patientName: 'Large File User',
        patientPhone: '+260977000004',
        fileData: `data:image/jpeg;base64,${over5Mb}`,
      },
    });
    assert.equal(res400.status, 400);
    assert.match(String(res400.data?.message || ''), /5 MB/i);

    const over8Mb = Buffer.alloc(6.5 * 1024 * 1024, 0x42).toString('base64');
    const res413 = await requestJson('/api/prescriptions/upload', {
      method: 'POST',
      body: {
        patientName: 'Huge Body User',
        patientPhone: '+260977000005',
        fileData: `data:image/jpeg;base64,${over8Mb}`,
      },
    });
    assert.equal(res413.status, 413);
  });

  test('upload failure creates no DB record and DB failure removes uploaded file (zero orphans)', async () => {
    const beforeCount = await Prescription.count();

    // 1. Storage upload failure must not create an incomplete prescription row
    const failingStorage = new PrescriptionStorageService({
      env: {
        NODE_ENV: 'production',
        PRESCRIPTION_STORAGE_PROVIDER: 'r2',
        R2_ACCOUNT_ID: 'acct123',
        R2_BUCKET_NAME: 'private-rx',
        R2_ACCESS_KEY_ID: 'key123',
        R2_SECRET_ACCESS_KEY: 'secret123',
      },
      fetchImpl: async () => ({ ok: false, status: 500 }),
    });
    const serviceWithFailingUpload = new StoreService(failingStorage);

    await assert.rejects(
      () => serviceWithFailingUpload.uploadPrescription({
        patientName: 'Upload Fail Patient',
        patientPhone: '+260977889900',
        deliveryPreference: 'pickup',
        fileData: `data:image/jpeg;base64,${TINY_JPEG_B64}`,
      }),
      (err) => err.getStatus && err.getStatus() === 503
    );
    assert.equal(await Prescription.count(), beforeCount);

    // 2. DB failure after successful storage upload must clean up the uploaded object
    const deletedKeys = [];
    const trackingStorage = new PrescriptionStorageService({
      env: { NODE_ENV: 'test', PRESCRIPTION_LOCAL_STORAGE_DIR: localStorageDir },
    });
    const originalDelete = trackingStorage.deleteDocument.bind(trackingStorage);
    let uploadedKey = null;
    const originalUpload = trackingStorage.uploadDocument.bind(trackingStorage);
    trackingStorage.uploadDocument = async (fileData) => {
      const result = await originalUpload(fileData);
      uploadedKey = result.key;
      return result;
    };
    trackingStorage.deleteDocument = async (doc) => {
      deletedKeys.push(doc.key);
      return originalDelete(doc);
    };

    const originalCreate = Prescription.create;
    Prescription.create = async () => {
      throw new Error('Simulated PostgreSQL write failure');
    };
    try {
      const serviceWithDbFailure = new StoreService(trackingStorage);
      await assert.rejects(
        () => serviceWithDbFailure.uploadPrescription({
          patientName: 'DB Fail Patient',
          patientPhone: '+260977889911',
          deliveryPreference: 'pickup',
          fileData: `data:image/jpeg;base64,${TINY_JPEG_B64}`,
        }),
        (err) => err.getStatus && err.getStatus() === 500
      );
    } finally {
      Prescription.create = originalCreate;
    }

    assert.ok(uploadedKey, 'Upload should have occurred before DB write');
    assert.deepEqual(deletedKeys, [uploadedKey], 'Uploaded file must be cleaned up when DB write fails');
    assert.equal(existsSync(join(localStorageDir, uploadedKey)), false, 'Orphan file must not remain on disk');
  });

  test('storage provider abstraction supports R2 (AWS SigV4), Supabase private buckets, and refuses unconfigured production', async () => {
    assert.equal(resolveStorageProvider({ NODE_ENV: 'production' }), null);

    // Cloudflare R2 provider
    const r2Calls = [];
    const r2Storage = new PrescriptionStorageService({
      env: {
        NODE_ENV: 'production',
        PRESCRIPTION_STORAGE_PROVIDER: 'r2',
        R2_ACCOUNT_ID: 'demoacct',
        R2_BUCKET_NAME: 'mediquick-rx-private',
        R2_ACCESS_KEY_ID: 'AKIAEXAMPLE',
        R2_SECRET_ACCESS_KEY: 'SECRETEXAMPLE',
        R2_REGION: 'auto',
      },
      fetchImpl: async (url, init) => {
        r2Calls.push({ url, method: init.method, headers: init.headers });
        if (init.method === 'GET') {
          return { ok: true, arrayBuffer: async () => TINY_PNG_BYTES };
        }
        return { ok: true };
      },
    });
    const r2Uploaded = await r2Storage.uploadDocument(`data:image/png;base64,${TINY_PNG_B64}`);
    assert.equal(r2Uploaded.provider, 'r2');
    assert.match(r2Calls[0].url, /^https:\/\/demoacct\.r2\.cloudflarestorage\.com\/mediquick-rx-private\/prescriptions\//);
    assert.match(r2Calls[0].headers.Authorization, /^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE\//);
    const r2Fetched = await r2Storage.fetchDocument(r2Uploaded);
    assert.deepEqual(r2Fetched.buffer, TINY_PNG_BYTES);
    await r2Storage.deleteDocument(r2Uploaded);
    assert.equal(r2Calls[2].method, 'DELETE');

    // Supabase Storage private bucket provider
    const supaCalls = [];
    const supaStorage = new PrescriptionStorageService({
      env: {
        NODE_ENV: 'production',
        PRESCRIPTION_STORAGE_PROVIDER: 'supabase',
        SUPABASE_URL: 'https://demo.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'service-role-placeholder',
        SUPABASE_PRESCRIPTION_BUCKET: 'prescriptions-private',
      },
      fetchImpl: async (url, init) => {
        supaCalls.push({ url, method: init.method, headers: init.headers });
        if (init.method === 'GET') {
          return { ok: true, arrayBuffer: async () => TINY_PDF_BYTES };
        }
        return { ok: true };
      },
    });
    const supaUploaded = await supaStorage.uploadDocument(`data:application/pdf;base64,${TINY_PDF_B64}`);
    assert.equal(supaUploaded.provider, 'supabase');
    assert.match(supaCalls[0].url, /^https:\/\/demo\.supabase\.co\/storage\/v1\/object\/prescriptions-private\//);
    const supaFetched = await supaStorage.fetchDocument(supaUploaded);
    assert.match(supaCalls[1].url, /\/storage\/v1\/object\/authenticated\/prescriptions-private\//);
    assert.deepEqual(supaFetched.buffer, TINY_PDF_BYTES);
    await supaStorage.deleteDocument(supaUploaded);
    assert.equal(supaCalls[2].method, 'DELETE');
  });

  test('public tracking redacts PII, returns clear 404 message, and reflects staff status updates', async () => {
    const upload = await requestJson('/api/prescriptions/upload', {
      method: 'POST',
      body: {
        patientName: 'Bwalya Mutale',
        patientPhone: '+260977554433',
        doctorName: 'Dr. Lungu',
        deliveryPreference: 'pickup',
        fileData: `data:application/pdf;base64,${TINY_PDF_B64}`,
      },
    });
    assert.equal(upload.status, 201);
    const ref = upload.data.prescriptionNumber;

    const trackBefore = await requestJson(`/api/prescriptions/track/${encodeURIComponent(ref)}`);
    assert.equal(trackBefore.status, 200);
    assert.equal(trackBefore.data.prescriptionNumber, ref);
    assert.equal(trackBefore.data.status, 'Pending');
    assert.equal(trackBefore.data.deliveryPreference, 'pickup');
    assert.equal(trackBefore.data.patientName, undefined);
    assert.equal(trackBefore.data.doctorName, undefined);

    const notFound = await requestJson('/api/prescriptions/track/RX-UNKNOWN999');
    assert.equal(notFound.status, 404);
    assert.match(String(notFound.data.message || ''), /Prescription not found/i);

    const queue = await requestJson('/api/prescriptions', { token: staffToken });
    assert.equal(queue.status, 200);
    const rows = queue.data.data || queue.data || [];
    const match = rows.find((item) => item.prescriptionNumber === ref);
    assert.ok(match);

    const invalidStatus = await requestJson(`/api/prescriptions/${match.id}/status`, {
      method: 'PUT',
      token: staffToken,
      body: { status: 'NotARealStatus' },
    });
    assert.equal(invalidStatus.status, 400);

    const updated = await requestJson(`/api/prescriptions/${match.id}/status`, {
      method: 'PUT',
      token: staffToken,
      body: { status: 'Ready for Pickup' },
    });
    assert.equal(updated.status, 200);

    const trackAfter = await requestJson(`/api/prescriptions/track/${encodeURIComponent(ref)}`);
    assert.equal(trackAfter.status, 200);
    assert.equal(trackAfter.data.status, 'Ready for Pickup');
  });
});
