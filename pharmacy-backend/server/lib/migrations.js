const { DataTypes, QueryTypes } = require('sequelize');
const { sequelize } = require('../models');
const migrationDefinitions = [
  require('../migrations/001-initial-schema'),
  require('../migrations/002-sync-customer-schema'),
  require('../migrations/003-sync-prescription-sales'),
  require('../migrations/004-update-medicine-image-type'),
  require('../migrations/005-fix-image-column'),
  require('../migrations/006-add-password-bootstrap-flag'),
  require('../migrations/007-add-audit-logs'),
  require('../migrations/008-add-query-performance-indexes'),
  require('../migrations/009-harden-inventory-persistence'),
  require('../migrations/010-add-idempotency-and-sync'),
  require('../migrations/011-add-product-taxonomy'),
  require('../migrations/012-add-customer-ecom-and-orders'),
  require('../migrations/013-add-sales-attribution'),
  require('../migrations/014-add-sale-reversal-audit'),
  require('../migrations/015-add-sale-payments'),
  require('../migrations/016-add-order-cancellation-audit'),
  require('../migrations/017-financial-reporting-integrity'),
  require('../migrations/018-expense-accounting-controls'),
  require('../migrations/019-search-enhancements-and-analytics'),
  require('../migrations/020-add-auth-audit-logs'),
  require('../migrations/021-batch-lifecycle-and-traceability'),
  require('../migrations/022-patient-registration-and-sale-customer-type'),
  require('../migrations/023-hybrid-online-order-fulfillment'),
  require('../migrations/024-prescription-document-storage'),
];

function normalizeTableName(table) {
  if (typeof table === 'string') {
    return table;
  }

  if (table && typeof table === 'object') {
    return table.tableName || table.name;
  }

  return '';
}

async function ensureMigrationsTable(queryInterface) {
  const tables = await queryInterface.showAllTables();
  const hasTable = tables
    .map(normalizeTableName)
    .some((table) => table.toLowerCase() === 'schemamigrations');

  if (!hasTable) {
    await queryInterface.createTable('SchemaMigrations', {
      id: {
        type: DataTypes.INTEGER,
        primaryKey: true,
        autoIncrement: true,
      },
      version: {
        type: DataTypes.STRING,
        allowNull: false,
        unique: true,
      },
      description: {
        type: DataTypes.STRING,
        allowNull: false,
      },
      executedAt: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW,
      },
    });
  }
}

async function runMigrations() {
  const queryInterface = sequelize.getQueryInterface();

  await ensureMigrationsTable(queryInterface);

  const appliedRows = await sequelize.query(
    'SELECT version FROM "SchemaMigrations"',
    { type: QueryTypes.SELECT }
  );
  const appliedVersions = new Set(appliedRows.map((row) => row.version));

  for (const migration of migrationDefinitions) {
    if (appliedVersions.has(migration.version)) {
      continue;
    }

    await migration.up({ queryInterface, sequelize, DataTypes });
    await queryInterface.bulkInsert('SchemaMigrations', [
      {
        version: migration.version,
        description: migration.description,
        executedAt: new Date(),
      },
    ]);
  }
}

module.exports = {
  runMigrations,
};
