'use strict';

const { QueryTypes } = require('sequelize');
const { buildParentMappingPlan } = require('../helpers/exam-redesign.helpers');
const { ensureConcurrentIndex } = require('../helpers/exam-redesign.helpers');

const INDEX_SQL = `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS
  uq_exams_canonical_scope ON exams (thematic_area_id, cycle_id)
  WHERE canonical_exam_id IS NULL`;

async function up(queryInterface) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    const exams = await queryInterface.sequelize.query(`
      SELECT id, title, description, thematic_area_id, cycle_id, stage, version,
             total_questions, total_marks, pass_percentage, is_published,
             is_authorized, created_by, updated_by, created_at, updated_at
      FROM exams
      ORDER BY thematic_area_id, cycle_id, id
      FOR UPDATE
    `, { transaction, type: QueryTypes.SELECT });
    const plan = buildParentMappingPlan(exams);

    for (const entry of plan) {
      const row = entry.source;
      await queryInterface.sequelize.query(`
        INSERT INTO exam_legacy_parent_mappings
          (legacy_exam_id, canonical_exam_id, stage, version)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (legacy_exam_id) DO NOTHING
      `, {
        bind: [entry.legacyExamId, entry.canonicalExamId, entry.stage, entry.version],
        transaction,
      });

      await queryInterface.sequelize.query(`
        INSERT INTO exam_question_sets
          (exam_id, stage, version, total_questions, total_marks, pass_percentage,
           is_published, is_authorized, created_by, updated_by, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
        ON CONFLICT (exam_id, stage, version) DO NOTHING
      `, {
        bind: [entry.canonicalExamId, entry.stage, entry.version, row.total_questions,
          row.total_marks, row.pass_percentage, row.is_published, row.is_authorized,
          row.created_by, row.updated_by, row.created_at, row.updated_at],
        transaction,
      });
    }

    // Reconcile pre-existing/partially-created rows without replacing data.
    const storedMappings = await queryInterface.sequelize.query(`
      SELECT legacy_exam_id, canonical_exam_id, stage, version
      FROM exam_legacy_parent_mappings
      ORDER BY legacy_exam_id
    `, { transaction, type: QueryTypes.SELECT });
    const expectedMappings = new Map(plan.map((entry) => [entry.legacyExamId, entry]));
    for (const stored of storedMappings) {
      const expected = expectedMappings.get(Number(stored.legacy_exam_id));
      if (!expected || Number(stored.canonical_exam_id) !== expected.canonicalExamId
        || stored.stage !== expected.stage || Number(stored.version) !== expected.version) {
        throw new Error(`Stored mapping for legacy Exam ${stored.legacy_exam_id} conflicts with the deterministic mapping plan.`);
      }
    }

    const storedSets = await queryInterface.sequelize.query(`
      SELECT s.exam_id, s.stage, s.version, s.total_questions, s.total_marks,
             s.pass_percentage, s.is_published, s.is_authorized,
             s.created_by, s.updated_by
      FROM exam_question_sets s
    `, { transaction, type: QueryTypes.SELECT });
    const expectedSets = new Map(plan.map((entry) => {
      const row = entry.source;
      return [`${entry.canonicalExamId}:${entry.stage}:${entry.version}`, row];
    }));
    for (const stored of storedSets) {
      const expected = expectedSets.get(`${stored.exam_id}:${stored.stage}:${stored.version}`);
      if (!expected || (
        Number(stored.total_questions) !== Number(expected.total_questions)
        || Number(stored.total_marks) !== Number(expected.total_marks)
        || (stored.pass_percentage == null ? null : Number(stored.pass_percentage)) !== (expected.pass_percentage == null ? null : Number(expected.pass_percentage))
        || stored.is_published !== expected.is_published
        || stored.is_authorized !== expected.is_authorized
        || stored.created_by !== expected.created_by
        || stored.updated_by !== expected.updated_by
      )) {
        throw new Error(`Existing question set ${stored.exam_id}/${stored.stage}/${stored.version} conflicts with legacy Exam data.`);
      }
    }

    await queryInterface.sequelize.query(`
      UPDATE exam_legacy_parent_mappings m
      SET question_set_id = s.id
      FROM exam_question_sets s
      WHERE s.exam_id = m.canonical_exam_id
        AND s.stage = m.stage
        AND s.version = m.version
        AND m.question_set_id IS DISTINCT FROM s.id
    `, { transaction });

    const [unmapped] = await queryInterface.sequelize.query(`
      SELECT legacy_exam_id
      FROM exam_legacy_parent_mappings
      WHERE question_set_id IS NULL
      LIMIT 1
    `, { transaction });
    if (unmapped.length) throw new Error('A legacy Exam did not map to a stage question set.');

    await queryInterface.sequelize.query(`
      UPDATE exams e
      SET canonical_exam_id = CASE
        WHEN m.legacy_exam_id = m.canonical_exam_id THEN NULL
        ELSE m.canonical_exam_id
      END
      FROM exam_legacy_parent_mappings m
      WHERE e.id = m.legacy_exam_id
        AND e.canonical_exam_id IS DISTINCT FROM CASE
          WHEN m.legacy_exam_id = m.canonical_exam_id THEN NULL
          ELSE m.canonical_exam_id
        END
    `, { transaction });
  });

  // Partial unique index leaves every legacy Exam row in place while enforcing
  // one canonical parent for each thematic-area/cycle scope.
  await ensureConcurrentIndex(queryInterface, 'uq_exams_canonical_scope', INDEX_SQL);
}

async function down() {
  throw new Error('Legacy Exam IDs are now mapped to canonical parents; use a reviewed forward migration to reverse this phase.');
}

module.exports = { up, down };
