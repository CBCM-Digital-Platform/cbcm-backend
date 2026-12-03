'use strict';

function normalizeLegacyStage(stage) {
  const value = String(stage || '').trim().toUpperCase().replace(/[ -]/g, '_');
  if (value === 'PRETEST') return 'PRE_TEST';
  if (value === 'PRE_TEST' || value === 'POST_TEST') return value;
  throw new Error(`Unsupported legacy Exam stage: ${stage}`);
}

function buildParentMappingPlan(exams) {
  const scopes = new Map();
  for (const row of exams) {
    const id = Number(row.id);
    const thematicAreaId = Number(row.thematic_area_id);
    const cycleId = Number(row.cycle_id);
    const version = Number(row.version || 1);
    if (!Number.isInteger(id) || !Number.isInteger(thematicAreaId) || !Number.isInteger(cycleId) || !Number.isInteger(version) || version < 1) {
      throw new Error(`Exam ${row.id} has invalid identity or version metadata.`);
    }
    const stage = normalizeLegacyStage(row.stage);
    const key = `${thematicAreaId}:${cycleId}`;
    if (!scopes.has(key)) scopes.set(key, []);
    scopes.get(key).push({ ...row, id, thematicAreaId, cycleId, stage, version });
  }

  const mapping = [];
  for (const [scope, rows] of scopes) {
    rows.sort((a, b) => a.id - b.id);
    const canonical = rows[0];
    for (const row of rows) {
      if (row.title !== canonical.title || (row.description ?? null) !== (canonical.description ?? null)) {
        throw new Error(`Conflicting Exam title/description metadata in scope ${scope}; review the parent merge before migrating.`);
      }
    }

    const stageVersions = new Set();
    for (const row of rows) {
      const versionKey = `${row.stage}:${row.version}`;
      if (stageVersions.has(versionKey)) {
        throw new Error(`Conflicting Exam records share scope ${scope}, stage ${row.stage}, version ${row.version}.`);
      }
      stageVersions.add(versionKey);
      mapping.push({ legacyExamId: row.id, canonicalExamId: canonical.id, source: row, stage: row.stage, version: row.version });
    }
  }

  return mapping.sort((a, b) => a.legacyExamId - b.legacyExamId);
}

async function ensureConcurrentIndex(queryInterface, name, createSql) {
  const [rows] = await queryInterface.sequelize.query(
    'SELECT i.indisvalid FROM pg_index i WHERE i.indexrelid = to_regclass($1)',
    { bind: [name] },
  );
  if (rows.length && rows[0].indisvalid) return;
  if (rows.length) await queryInterface.sequelize.query(`DROP INDEX CONCURRENTLY IF EXISTS "${name}"`);
  await queryInterface.sequelize.query(createSql);
}

module.exports = { normalizeLegacyStage, buildParentMappingPlan, ensureConcurrentIndex };
