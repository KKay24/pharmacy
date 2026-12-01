const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const tempDirectory = mkdtempSync(join(tmpdir(), 'mediquick-order-id-test-'));

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = '';
process.env.POSTGRES_URL = '';
process.env.SQLITE_STORAGE_PATH = join(tempDirectory, 'order-id-validation.sqlite');
process.env.PRESCRIPTION_LOCAL_STORAGE_DIR = join(tempDirectory, 'rx-storage');
process.env.ENABLE_DEMO_SEEDING = 'false';
process.env.JWT_SECRET = 'order-id-validation-test-secret-12345';

const { createApplication } = require('../src/main');
const { sequelize, User, Order } = require('../models');
const StoreService = require('../src/store/store.service');
const GlobalHttpExceptionFilter = require('../src/common/http-exception.filter');
const { parsePositiveIntId } = require('../src/common/id-validation');

let app;
let baseUrl;
let adminToken;
let createdOrder;

async function requestJson(urlPath, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

describe('Order ID Validation, Route Precedence & Error Handling Suite', () => {
  before(async () => {
    assert.equal(sequelize.getDialect(), 'sqlite');
    app = await createApplication();
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address();
    baseUrl = `http://127.0.0.1:${address.port}`;

    // Initialize migrations
    await requestJson('/api/products/categories');

    const adminReg = await requestJson('/api/auth/register', {
      method: 'POST',
      body: {
        username: 'order_id_admin',
        name: 'Order Admin',
        phone: '+260977330011',
        email: 'order.admin@example.test',
        password: 'Password123!',
      },
    });
    assert.equal(adminReg.status, 201);
    await User.update({ role: 'admin' }, { where: { id: adminReg.data.user.id } });

    const adminLogin = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { username: 'order_id_admin', password: 'Password123!' },
    });
    assert.equal(adminLogin.status, 200);
    adminToken = adminLogin.data.token;

    createdOrder = await Order.create({
      orderNumber: 'ORD-VALID-0001',
      customerName: 'Valid Patient',
      customerPhone: '+260977330099',
      deliveryMethod: 'pickup',
      paymentMethod: 'Mobile Money',
      paymentStatus: 'Paid',
      orderStatus: 'Order Placed',
      subtotal: 120,
      deliveryFee: 0,
      totalAmount: 120,
      items: [],
      date: new Date(),
    });
  });

  after(async () => {
    if (app) await app.close();
    await sequelize.close();
    rmSync(tempDirectory, { recursive: true, force: true });
  });

  test('parsePositiveIntId accepts positive integers and rejects all invalid values with 400', () => {
    assert.equal(parsePositiveIntId(1, 'order ID'), 1);
    assert.equal(parsePositiveIntId('42', 'order ID'), 42);

    const invalidInputs = [
      undefined,
      null,
      NaN,
      '',
      '   ',
      'abc',
      'NaN',
      'undefined',
      'null',
      'ORD-123',
      '-1',
      -5,
      '0',
      0,
      '1.5',
      1.5,
      '12px',
      '9999999999999',
      {},
      [],
    ];

    for (const bad of invalidInputs) {
      assert.throws(
        () => parsePositiveIntId(bad, 'order ID'),
        (err) => err.getStatus && err.getStatus() === 400,
        `Expected 400 for input: ${String(bad)}`
      );
    }
  });

  test('StoreService.getOrder validates ID directly for valid, missing, undefined, null, empty, NaN, negative, decimal, and string inputs', async () => {
    const service = new StoreService();

    const valid = await service.getOrder(createdOrder.id);
    assert.equal(valid.id, createdOrder.id);
    assert.equal(valid.orderNumber, 'ORD-VALID-0001');

    const invalidDirectCases = [
      'invalid-string',
      'NaN',
      NaN,
      undefined,
      null,
      '',
      '   ',
      -1,
      '-10',
      0,
      '0',
      1.5,
      '1.5',
    ];
    for (const badId of invalidDirectCases) {
      await assert.rejects(
        () => service.getOrder(badId),
        (err) => err.getStatus && err.getStatus() === 400,
        `Direct getOrder(${String(badId)}) should reject with 400`
      );
    }

    await assert.rejects(
      () => service.getOrder(999999),
      (err) => err.getStatus && err.getStatus() === 404
    );
  });

  test('GET /api/orders/:id returns 200 for valid ID, 404 for non-existent ID, and 400 without raw DB errors for invalid IDs', async () => {
    const validRes = await requestJson(`/api/orders/${createdOrder.id}`, { token: adminToken });
    assert.equal(validRes.status, 200);
    assert.equal(validRes.data.id, createdOrder.id);
    assert.equal(validRes.data.orderNumber, 'ORD-VALID-0001');

    const notFoundRes = await requestJson('/api/orders/999999', { token: adminToken });
    assert.equal(notFoundRes.status, 404);
    assert.equal(notFoundRes.data.message, 'Order not found');

    const invalidRouteSegments = [
      'abc',
      'NaN',
      'undefined',
      'null',
      '%20',
      '-5',
      '0',
      '1.5',
      'ORD-VALID-0001',
      '9999999999999',
    ];
    for (const segment of invalidRouteSegments) {
      const res = await requestJson(`/api/orders/${segment}`, { token: adminToken });
      assert.equal(res.status, 400, `GET /api/orders/${segment} should return 400`);
      const serialized = JSON.stringify(res.data || {});
      assert.doesNotMatch(serialized, /Sequelize|column\s+"?nan"?|SELECT\s+/i);
      assert.match(String(res.data?.message || ''), /Invalid order ID/i);
    }
  });

  test('static /api/orders/* endpoints route ahead of /api/orders/:id and never trigger NaN queries', async () => {
    const readiness = await requestJson('/api/orders/payment-readiness');
    assert.equal(readiness.status, 200);
    assert.equal(typeof readiness.data.available, 'boolean');

    const tasks = await requestJson('/api/orders/replenishment-tasks', { token: adminToken });
    assert.equal(tasks.status, 200);
    assert.ok(Array.isArray(tasks.data));

    const report = await requestJson('/api/orders/reports/fulfillment', { token: adminToken });
    assert.equal(report.status, 200);
    assert.equal(typeof report.data.pickupOrders, 'number');
  });

  test('other parameterized endpoints also reject invalid IDs with HTTP 400', async () => {
    const statusRes = await requestJson('/api/orders/NaN/status', {
      method: 'PUT',
      token: adminToken,
      body: { status: 'Confirmed' },
    });
    assert.equal(statusRes.status, 400);

    const handoverRes = await requestJson('/api/orders/undefined/pickup/handover', {
      method: 'POST',
      token: adminToken,
      body: { pickupReference: 'ABC123' },
    });
    assert.equal(handoverRes.status, 400);

    const productRes = await requestJson('/api/products/not-an-id');
    assert.equal(productRes.status, 400);

    const rxDocRes = await requestJson('/api/prescriptions/NaN/document', { token: adminToken });
    assert.equal(rxDocRes.status, 400);

    const rxStatusRes = await requestJson('/api/prescriptions/-4/status', {
      method: 'PUT',
      token: adminToken,
      body: { status: 'Filled' },
    });
    assert.equal(rxStatusRes.status, 400);
  });

  test('GlobalHttpExceptionFilter sanitizes raw Sequelize/PostgreSQL errors without leaking SQL or column names', () => {
    const filter = new GlobalHttpExceptionFilter();
    let capturedStatus = null;
    let capturedPayload = null;
    const mockHost = {
      switchToHttp: () => ({
        getRequest: () => ({ method: 'GET', path: '/api/orders/NaN' }),
        getResponse: () => ({
          headersSent: false,
          status(code) {
            capturedStatus = code;
            return this;
          },
          json(body) {
            capturedPayload = body;
            return body;
          },
        }),
      }),
    };

    const rawDbError = new Error('column "nan" does not exist');
    rawDbError.name = 'SequelizeDatabaseError';
    rawDbError.parent = { code: '42703' };

    filter.catch(rawDbError, mockHost);
    assert.equal(capturedStatus, 500);
    assert.doesNotMatch(JSON.stringify(capturedPayload), /nan|42703|Sequelize/i);
    assert.equal(capturedPayload.message, 'An unexpected error occurred while processing the request.');

    const invalidInputErr = new Error('invalid input syntax for type integer: "abc"');
    invalidInputErr.name = 'SequelizeDatabaseError';
    invalidInputErr.parent = { code: '22P02' };

    filter.catch(invalidInputErr, mockHost);
    assert.equal(capturedStatus, 400);
    assert.doesNotMatch(JSON.stringify(capturedPayload), /22P02|integer|abc/i);
  });
});
