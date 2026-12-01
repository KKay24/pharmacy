#!/usr/bin/env node
'use strict';

require('dotenv').config();

const { Op } = require('sequelize');
const { sequelize, Prescription } = require('../models');
const { runMigrations } = require('../lib/migrations');
const { PrescriptionStorageService } = require('../src/prescriptions/prescription-storage.service');

function parseArgs(argv) {
  const options = { dryRun: false, limit: 100 };
  for (const arg of argv) {
    if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg.startsWith('--limit=')) {
      const value = Number.parseInt(arg.slice('--limit='.length), 10);
      if (Number.isInteger(value) && value > 0) {
        options.limit = value;
      }
    }
  }
  return options;
}

async function migrateLegacyPrescriptionDocuments({
  dryRun = false,
  limit = 100,
  storageService = new PrescriptionStorageService(),
} = {}) {
  await sequelize.authenticate();
  await runMigrations();

  const provider = storageService.getActiveProvider();
  if (!provider) {
    throw new Error(
      'No external prescription storage provider is configured. Set R2_*/PRESCRIPTION_STORAGE_* or SUPABASE_* env vars before running this backfill.'
    );
  }

  const rows = await Prescription.findAll({
    where: {
      documentStorageKey: null,
      imagePath: { [Op.like]: 'data:%' },
    },
    order: [['id', 'ASC']],
    limit,
  });

  const summary = {
    provider,
    dryRun,
    scanned: rows.length,
    migrated: 0,
    skipped: 0,
    failed: 0,
  };

  for (const row of rows) {
    if (dryRun) {
      summary.migrated += 1;
      continue;
    }

    let uploaded = null;
    try {
      uploaded = await storageService.uploadDocument(row.imagePath);
      if (!uploaded) {
        summary.skipped += 1;
        continue;
      }

      await row.update({
        imagePath: null,
        documentStorageProvider: uploaded.provider,
        documentStorageKey: uploaded.key,
        documentMimeType: uploaded.mimeType,
        documentSizeBytes: uploaded.sizeBytes,
      });
      summary.migrated += 1;
    } catch (error) {
      if (uploaded) {
        await storageService.deleteDocument(uploaded);
      }
      summary.failed += 1;
      console.error(JSON.stringify({
        event: 'prescription_backfill_row_failed',
        prescriptionId: row.id,
        errorName: error?.name || 'Error',
      }));
    }
  }

  return summary;
}

if (require.main === module) {
  const options = parseArgs(process.argv.slice(2));
  migrateLegacyPrescriptionDocuments(options)
    .then((summary) => {
      console.log(JSON.stringify({ event: 'prescription_backfill_complete', ...summary }));
      return sequelize.close();
    })
    .then(() => {
      process.exit(0);
    })
    .catch(async (error) => {
      console.error(JSON.stringify({
        event: 'prescription_backfill_failed',
        errorName: error?.name || 'Error',
        message: error?.message || 'Backfill failed',
      }));
      try {
        await sequelize.close();
      } catch {}
      process.exit(1);
    });
}

module.exports = { migrateLegacyPrescriptionDocuments };
