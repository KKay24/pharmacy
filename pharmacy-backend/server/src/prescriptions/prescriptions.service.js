const { randomBytes } = require('node:crypto');
const {
  BadRequestException,
  HttpException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} = require('@nestjs/common');
const { col, fn } = require('sequelize');
const { Prescription, Customer } = require('../../models');
const { paginatedResponse, parsePagination } = require('../common/pagination');
const { parsePositiveIntId } = require('../common/id-validation');
const {
  PrescriptionStorageService,
  sendPrescriptionDocumentResponse,
} = require('./prescription-storage.service');

const VALID_PRESCRIPTION_STATUSES = ['Pending', 'Ready for Pickup', 'Filled', 'On Hold', 'Cancelled'];

class PrescriptionsService {
  constructor(prescriptionStorage = null) {
    this.prescriptionStorage = prescriptionStorage || new PrescriptionStorageService();
  }

  async list(query) {
    try {
      const pagination = parsePagination(query);
      const result = await Prescription.findAndCountAll({
        attributes: {
          exclude: ['imagePath'],
          include: [[fn('LENGTH', col('imagePath')), 'documentSize']],
        },
        include: [Customer],
        order: [['date', 'DESC']],
        distinct: true,
        limit: pagination.limit,
        offset: pagination.offset,
      });
      const rows = result.rows.map((prescription) => {
        const plain = prescription.get({ plain: true });
        const hasDocument = Boolean(plain.documentStorageKey)
          || Number(prescription.get('documentSize') || 0) > 0;
        const { documentStorageKey, documentStorageProvider, ...safeRow } = plain;
        return {
          ...safeRow,
          imagePath: null,
          hasDocument,
        };
      });
      return paginatedResponse(rows, result.count, pagination);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new InternalServerErrorException('Failed to fetch prescriptions');
    }
  }

  async getDocument(id, options = {}) {
    const prescriptionId = parsePositiveIntId(id, 'prescription ID');
    const prescription = await Prescription.findByPk(prescriptionId, {
      attributes: [
        'id',
        'prescriptionNumber',
        'imagePath',
        'documentStorageProvider',
        'documentStorageKey',
        'documentMimeType',
        'documentSizeBytes',
      ],
    });
    if (!prescription) throw new NotFoundException('Prescription not found');
    const resolved = await this.prescriptionStorage.resolvePrescriptionDocument(prescription);
    return sendPrescriptionDocumentResponse(prescription, resolved, options);
  }

  async create(body = {}) {
    if (!body || typeof body !== 'object') {
      throw new BadRequestException('Invalid prescription payload');
    }

    const patientName = typeof body.patientName === 'string' ? body.patientName.trim() : '';
    const prescriber = typeof body.prescriber === 'string' && body.prescriber.trim()
      ? body.prescriber.trim().slice(0, 160)
      : (typeof body.doctorName === 'string' && body.doctorName.trim()
        ? body.doctorName.trim().slice(0, 160)
        : 'Self/Prescription Upload');
    const medications = typeof body.medications === 'string' && body.medications.trim()
      ? body.medications.trim()
      : 'Prescription Document Uploaded';

    if (!patientName) {
      throw new BadRequestException('Patient name is required');
    }

    const status = body.status || 'Pending';
    if (!VALID_PRESCRIPTION_STATUSES.includes(status)) {
      throw new BadRequestException('Invalid prescription status');
    }

    let customerId = null;
    if (body.customerId !== undefined && body.customerId !== null && body.customerId !== '') {
      customerId = parsePositiveIntId(body.customerId, 'customer ID');
      const existingCustomer = await Customer.findByPk(customerId, { attributes: ['id'] });
      if (!existingCustomer) {
        throw new BadRequestException('Selected customer does not exist');
      }
    }

    const rawFileData = body.fileData
      || (typeof body.imagePath === 'string' && body.imagePath.trim().startsWith('data:')
        ? body.imagePath
        : null);
    let uploaded = null;
    if (rawFileData) {
      uploaded = await this.prescriptionStorage.uploadDocument(rawFileData);
    }

    const prescriptionNumber = typeof body.prescriptionNumber === 'string' && body.prescriptionNumber.trim()
      ? body.prescriptionNumber.trim().slice(0, 64)
      : `RX-${randomBytes(16).toString('hex').toUpperCase()}`;

    try {
      const created = await Prescription.create({
        prescriptionNumber,
        customerId,
        patientName: patientName.slice(0, 120),
        patientPhone: typeof body.patientPhone === 'string' && body.patientPhone.trim()
          ? body.patientPhone.trim().slice(0, 32)
          : null,
        doctorName: typeof body.doctorName === 'string' && body.doctorName.trim()
          ? body.doctorName.trim().slice(0, 120)
          : null,
        prescriber,
        medications: medications.slice(0, 2000),
        date: body.date || new Date().toISOString().split('T')[0],
        dueDate: body.dueDate || null,
        status,
        insurance: typeof body.insurance === 'string' && body.insurance.trim()
          ? body.insurance.trim().slice(0, 120)
          : 'Self-Pay',
        imagePath: null,
        documentStorageProvider: uploaded ? uploaded.provider : null,
        documentStorageKey: uploaded ? uploaded.key : null,
        documentMimeType: uploaded ? uploaded.mimeType : null,
        documentSizeBytes: uploaded ? uploaded.sizeBytes : null,
        deliveryPreference: body.deliveryPreference === 'pickup' ? 'pickup' : 'delivery',
        deliveryAddress: typeof body.deliveryAddress === 'string' && body.deliveryAddress.trim()
          ? body.deliveryAddress.trim().slice(0, 500)
          : null,
        notes: typeof body.notes === 'string' && body.notes.trim()
          ? body.notes.trim().slice(0, 2000)
          : null,
      });
      const plain = created.get({ plain: true });
      const { documentStorageKey, documentStorageProvider, ...safe } = plain;
      return { ...safe, hasDocument: Boolean(uploaded) };
    } catch (error) {
      if (uploaded) {
        await this.prescriptionStorage.deleteDocument(uploaded);
      }
      if (error instanceof HttpException) throw error;
      throw new BadRequestException('Failed to create prescription');
    }
  }

  async updateStatus(id, status) {
    const prescriptionId = parsePositiveIntId(id, 'prescription ID');
    if (!VALID_PRESCRIPTION_STATUSES.includes(status)) {
      throw new BadRequestException('Invalid prescription status');
    }
    try {
      const item = await Prescription.findByPk(prescriptionId);
      if (!item) throw new NotFoundException('Not found');
      await item.update({ status });
      return item;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new InternalServerErrorException('Update failed');
    }
  }
}

Injectable()(PrescriptionsService);
Inject(PrescriptionStorageService)(PrescriptionsService, undefined, 0);
module.exports = PrescriptionsService;