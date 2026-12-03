'use strict';

const { QueryTypes } = require('sequelize');
const { ensureConcurrentIndex } = require('../helpers/exam-redesign.helpers');

const BATCH_SIZE = 500;
const FOREIGN_KEYS = [
	['fk_exams_canonical_parent', 'exams', 'FOREIGN KEY (canonical_exam_id) REFERENCES exams(id) ON DELETE RESTRICT ON UPDATE CASCADE'],
	['fk_exam_question_sets_exam', 'exam_question_sets', 'FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE RESTRICT ON UPDATE CASCADE'],
	['fk_exam_legacy_mapping_legacy_exam', 'exam_legacy_parent_mappings', 'FOREIGN KEY (legacy_exam_id) REFERENCES exams(id) ON DELETE RESTRICT ON UPDATE CASCADE'],
	['fk_exam_legacy_mapping_canonical_exam', 'exam_legacy_parent_mappings', 'FOREIGN KEY (canonical_exam_id) REFERENCES exams(id) ON DELETE RESTRICT ON UPDATE CASCADE'],
	['fk_exam_legacy_mapping_question_set', 'exam_legacy_parent_mappings', 'FOREIGN KEY (question_set_id) REFERENCES exam_question_sets(id) ON DELETE RESTRICT ON UPDATE CASCADE'],
	['fk_exam_questions_question_set', 'exam_questions', 'FOREIGN KEY (question_set_id, exam_id) REFERENCES exam_question_sets(id, exam_id) ON DELETE RESTRICT ON UPDATE CASCADE'],
	['fk_exam_answer_keys_question_set', 'exam_answer_keys', 'FOREIGN KEY (question_set_id) REFERENCES exam_question_sets(id) ON DELETE RESTRICT ON UPDATE CASCADE'],
	['fk_exam_answer_keys_set_question', 'exam_answer_keys', 'FOREIGN KEY (question_set_id, question_id) REFERENCES exam_questions(question_set_id, id) ON DELETE RESTRICT ON UPDATE CASCADE'],
	['fk_exam_answer_keys_question_option', 'exam_answer_keys', 'FOREIGN KEY (question_id, correct_option_id) REFERENCES exam_options(question_id, id) ON DELETE RESTRICT ON UPDATE CASCADE'],
	['fk_exam_submissions_question_set_parent_stage', 'exam_submissions', 'FOREIGN KEY (question_set_id, exam_id, stage) REFERENCES exam_question_sets(id, exam_id, stage) ON DELETE RESTRICT ON UPDATE CASCADE'],
	['fk_exam_submission_results_question_set_parent_stage', 'exam_submission_results', 'FOREIGN KEY (question_set_id, exam_id, stage) REFERENCES exam_question_sets(id, exam_id, stage) ON DELETE RESTRICT ON UPDATE CASCADE'],
];

async function assertNoRows(queryInterface, name, sql) {
  const rows = await queryInterface.sequelize.query(sql, { type: QueryTypes.SELECT });
  if (rows.length) throw new Error(`${name} verification failed; sample IDs: ${rows.map((row) => row.id ?? row.question_id ?? row.legacy_exam_id).join(', ')}`);
}

async function assertNoStageCollisions(queryInterface, table) {
  const rows = await queryInterface.sequelize.query(`
    SELECT m.canonical_exam_id AS id, x.mentee_id, x.stage, COUNT(*) AS row_count
    FROM ${table} x
    JOIN exam_legacy_parent_mappings m ON m.question_set_id = x.question_set_id
    GROUP BY m.canonical_exam_id, x.mentee_id, x.stage
    HAVING COUNT(*) > 1
    LIMIT 20
  `, { type: QueryTypes.SELECT });
  if (rows.length) throw new Error(`${table} has duplicate mentee/stage submissions across legacy Exam IDs; no rows were merged or removed.`);
}

async function reparentBatch(queryInterface, table) {
  return queryInterface.sequelize.transaction((transaction) => queryInterface.sequelize.query(`
    WITH batch AS (
      SELECT x.id
      FROM ${table} x
      JOIN exam_legacy_parent_mappings m ON m.question_set_id = x.question_set_id
      WHERE x.exam_id <> m.canonical_exam_id
      ORDER BY x.id
      LIMIT $1
    )
    UPDATE ${table} x
    SET exam_id = m.canonical_exam_id
    FROM batch b, exam_legacy_parent_mappings m
    WHERE x.id = b.id AND m.question_set_id = x.question_set_id
      AND x.exam_id <> m.canonical_exam_id
    RETURNING x.id
  `, { bind: [BATCH_SIZE], transaction, type: QueryTypes.SELECT }));
}

async function reparentUntilDone(queryInterface, table) {
  while ((await reparentBatch(queryInterface, table)).length > 0) {
    // Stable ID batches commit independently and can be safely repeated.
  }
}

async function addAndValidateForeignKey(queryInterface, name, table, definition) {
  const [rows] = await queryInterface.sequelize.query(
    'SELECT convalidated FROM pg_constraint WHERE conname = $1', { bind: [name] },
  );
  if (!rows.length) {
    await queryInterface.sequelize.query(`ALTER TABLE ${table} ADD CONSTRAINT ${name} ${definition} NOT VALID`);
  }
  await queryInterface.sequelize.query(`ALTER TABLE ${table} VALIDATE CONSTRAINT ${name}`);
}

async function addAndValidateNotNull(queryInterface, table, name) {
  const [rows] = await queryInterface.sequelize.query(
    'SELECT convalidated FROM pg_constraint WHERE conname = $1', { bind: [name] },
  );
  if (!rows.length) {
    await queryInterface.sequelize.query(`ALTER TABLE ${table} ADD CONSTRAINT ${name} CHECK (question_set_id IS NOT NULL) NOT VALID`);
  }
  await queryInterface.sequelize.query(`ALTER TABLE ${table} VALIDATE CONSTRAINT ${name}`);
  await queryInterface.sequelize.query(`ALTER TABLE ${table} ALTER COLUMN question_set_id SET NOT NULL`);
  await queryInterface.sequelize.query(`ALTER TABLE ${table} DROP CONSTRAINT ${name}`);
}

async function verifyMappings(queryInterface) {
  await assertNoRows(queryInterface, 'parent mapping', `
    SELECT m.legacy_exam_id AS id FROM exam_legacy_parent_mappings m
    LEFT JOIN exams e ON e.id = m.legacy_exam_id
    LEFT JOIN exams c ON c.id = m.canonical_exam_id
    LEFT JOIN exam_question_sets s ON s.id = m.question_set_id
    WHERE e.id IS NULL OR c.id IS NULL OR s.id IS NULL
       OR s.exam_id <> m.canonical_exam_id OR s.stage <> m.stage OR s.version <> m.version
       OR e.canonical_exam_id IS DISTINCT FROM NULLIF(m.canonical_exam_id, m.legacy_exam_id)
    LIMIT 20
  `);
  await assertNoRows(queryInterface, 'question mapping', `
    SELECT q.id FROM exam_questions q
    LEFT JOIN exam_legacy_parent_mappings m ON m.question_set_id = q.question_set_id
    WHERE q.question_set_id IS NULL OR m.question_set_id IS NULL
    LIMIT 20
  `);
  await assertNoRows(queryInterface, 'submission mapping', `
    SELECT x.id FROM exam_submissions x
    LEFT JOIN exam_question_sets s ON s.id = x.question_set_id
    WHERE x.question_set_id IS NULL OR s.id IS NULL OR s.stage <> x.stage
    LIMIT 20
  `);
  await assertNoRows(queryInterface, 'result mapping', `
    SELECT x.id FROM exam_submission_results x
    LEFT JOIN exam_question_sets s ON s.id = x.question_set_id
    WHERE x.question_set_id IS NULL OR s.id IS NULL OR s.stage <> x.stage
    LIMIT 20
  `);
  await assertNoRows(queryInterface, 'Answer Key ownership', `
    SELECT k.question_id FROM exam_answer_keys k
    LEFT JOIN exam_questions q
      ON q.id = k.question_id AND q.question_set_id = k.question_set_id
    LEFT JOIN exam_options o
      ON o.id = k.correct_option_id AND o.question_id = k.question_id AND o.is_correct = TRUE
    WHERE q.id IS NULL OR o.id IS NULL
    LIMIT 20
  `);
  await assertNoRows(queryInterface, 'missing Answer Key', `
    SELECT q.id FROM exam_questions q
    LEFT JOIN exam_answer_keys k ON k.question_id = q.id
    WHERE k.id IS NULL LIMIT 20
  `);
  await assertNoRows(queryInterface, 'question-set order uniqueness', `
    SELECT MIN(id) AS id FROM exam_questions
    GROUP BY question_set_id, order_number HAVING COUNT(*) > 1 LIMIT 20
  `);
}

async function up(queryInterface) {
  await verifyMappings(queryInterface);
  await assertNoStageCollisions(queryInterface, 'exam_submissions');
  await assertNoStageCollisions(queryInterface, 'exam_submission_results');

  // Build replacement indexes without blocking normal reads/writes.
  await ensureConcurrentIndex(queryInterface, 'uq_exam_questions_set_order', `CREATE UNIQUE INDEX CONCURRENTLY uq_exam_questions_set_order ON exam_questions (question_set_id, order_number)`);
  await ensureConcurrentIndex(queryInterface, 'uq_exam_questions_set_id_id', `CREATE UNIQUE INDEX CONCURRENTLY uq_exam_questions_set_id_id ON exam_questions (question_set_id, id)`);
  await ensureConcurrentIndex(queryInterface, 'uq_exam_options_question_id_id', `CREATE UNIQUE INDEX CONCURRENTLY uq_exam_options_question_id_id ON exam_options (question_id, id)`);
  await ensureConcurrentIndex(queryInterface, 'uq_exam_question_sets_id_exam', `CREATE UNIQUE INDEX CONCURRENTLY uq_exam_question_sets_id_exam ON exam_question_sets (id, exam_id)`);
  await ensureConcurrentIndex(queryInterface, 'uq_exam_question_sets_id_exam_stage', `CREATE UNIQUE INDEX CONCURRENTLY uq_exam_question_sets_id_exam_stage ON exam_question_sets (id, exam_id, stage)`);

  // The old (exam_id, order_number) unique index cannot survive canonicalizing
  // PRE_TEST and POST_TEST questions that both use order_number 1, etc.
  await queryInterface.sequelize.query('DROP INDEX CONCURRENTLY IF EXISTS uq_exam_questions_exam_order');

  for (const table of ['exam_questions', 'exam_submissions', 'exam_submission_results']) {
    await reparentUntilDone(queryInterface, table);
  }

  await assertNoRows(queryInterface, 'canonical child references', `
    SELECT q.id FROM exam_questions q
    JOIN exam_question_sets s ON s.id = q.question_set_id
    WHERE q.exam_id <> s.exam_id LIMIT 20
  `);
  await assertNoRows(queryInterface, 'canonical submission references', `
    SELECT x.id FROM exam_submissions x
    JOIN exam_question_sets s ON s.id = x.question_set_id
    WHERE x.exam_id <> s.exam_id OR x.stage <> s.stage LIMIT 20
  `);
  await assertNoRows(queryInterface, 'canonical result references', `
    SELECT x.id FROM exam_submission_results x
    JOIN exam_question_sets s ON s.id = x.question_set_id
    WHERE x.exam_id <> s.exam_id OR x.stage <> s.stage LIMIT 20
  `);

  await addAndValidateNotNull(queryInterface, 'exam_questions', 'ck_exam_questions_question_set_id_nn');
  await addAndValidateNotNull(queryInterface, 'exam_submissions', 'ck_exam_submissions_question_set_id_nn');
  await addAndValidateNotNull(queryInterface, 'exam_submission_results', 'ck_exam_submission_results_question_set_id_nn');

  // Legacy exam_attempts/exam_results intentionally continue pointing at the
  // retained alias IDs. Their ID -> canonical/stage mapping remains queryable.
  for (const [name, table, definition] of FOREIGN_KEYS) {
    await addAndValidateForeignKey(queryInterface, name, table, definition);
  }
}

async function down() {
  throw new Error('Canonical Exam references and validated Answer Keys are in use; rollback requires a reviewed forward migration.');
}

module.exports = { up, down, verifyMappings, assertNoStageCollisions, reparentUntilDone, FOREIGN_KEYS };
