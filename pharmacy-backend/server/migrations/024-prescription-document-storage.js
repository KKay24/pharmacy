async function columnExists(queryInterface, tableName, columnName) {
  const tableDefinition = await queryInterface.describeTable(tableName);
  return Boolean(tableDefinition[columnName]);
}

async function addIndexIfMissing(queryInterface, tableName, fields, options = {}) {
  const indexes = await queryInterface.showIndex(tableName);
  const name = options.name || `${tableName}_${fields.join('_')}_idx`;
  if (indexes.some((index) => index.name === name)) return;
  await queryInterface.addIndex(tableName, fields, { ...options, name });
}

module.exports = {
  version: '024',
  description: 'Add private external document storage metadata columns and unique prescriptionNumber index to Prescriptions',
  async up({ queryInterface, DataTypes }) {
    if (!(await columnExists(queryInterface, 'Prescriptions', 'documentStorageProvider'))) {
      await queryInterface.addColumn('Prescriptions', 'documentStorageProvider', {
        type: DataTypes.STRING(32),
        allowNull: true,
      });
    }
    if (!(await columnExists(queryInterface, 'Prescriptions', 'documentStorageKey'))) {
      await queryInterface.addColumn('Prescriptions', 'documentStorageKey', {
        type: DataTypes.STRING(512),
        allowNull: true,
      });
    }
    if (!(await columnExists(queryInterface, 'Prescriptions', 'documentMimeType'))) {
      await queryInterface.addColumn('Prescriptions', 'documentMimeType', {
        type: DataTypes.STRING(100),
        allowNull: true,
      });
    }
    if (!(await columnExists(queryInterface, 'Prescriptions', 'documentSizeBytes'))) {
      await queryInterface.addColumn('Prescriptions', 'documentSizeBytes', {
        type: DataTypes.INTEGER,
        allowNull: true,
      });
    }

    await addIndexIfMissing(queryInterface, 'Prescriptions', ['prescriptionNumber'], {
      name: 'Prescriptions_prescriptionNumber_unique_idx',
      unique: true,
    });
    await addIndexIfMissing(queryInterface, 'Prescriptions', ['documentStorageKey'], {
      name: 'Prescriptions_documentStorageKey_idx',
    });
  },
};
