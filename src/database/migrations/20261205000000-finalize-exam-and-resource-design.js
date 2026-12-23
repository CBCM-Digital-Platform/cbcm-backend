'use strict';

const { QueryTypes } = require('sequelize');
const { ensureConcurrentIndex } = require('../helpers/exam-redesign.helpers');

const BATCH_SIZE = 500;

async function updateBatch(queryInterface, table, whereSql, setSql) {
  return queryInterface.sequelize.transaction((transaction) => queryInterface.sequelize.query(`
    WITH batch AS (
      SELECT id FROM ${table}
      WHERE ${whereSql}
      ORDER BY id LIMIT $1
    )
    UPDATE ${table} target
    SET ${setSql}
    FROM batch
    WHERE target.id = batch.id
    RETURNING target.id
  `, { bind: [BATCH_SIZE], transaction, type: QueryTypes.SELECT }));
}

async function updateUntilDone(queryInterface, table, whereSql, setSql) {
  while ((await updateBatch(queryInterface, table, whereSql, setSql)).length > 0) {
    // Each range-sized batch commits independently and is restartable.
  }
}

async function ensureCheck(queryInterface, name, table, expression) {
  const [rows] = await queryInterface.sequelize.query(
    'SELECT convalidated FROM pg_constraint WHERE conname = $1', { bind: [name] },
  );
  if (!rows.length) await queryInterface.sequelize.query(`ALTER TABLE ${table} ADD CONSTRAINT ${name} CHECK (${expression}) NOT VALID`);
  await queryInterface.sequelize.query(`ALTER TABLE ${table} VALIDATE CONSTRAINT ${name}`);
}

async function verifyExamData(queryInterface) {
  const checks = [
    ['unmapped legacy Exam', `SELECT m.legacy_exam_id AS id FROM exam_legacy_parent_mappings m LEFT JOIN exam_question_sets s ON s.id=m.question_set_id WHERE s.id IS NULL LIMIT 20`],
    ['unmapped questions', `SELECT id FROM exam_questions WHERE question_set_id IS NULL LIMIT 20`],
    ['unmapped submissions', `SELECT id FROM exam_submissions WHERE question_set_id IS NULL LIMIT 20`],
    ['unmapped results', `SELECT id FROM exam_submission_results WHERE question_set_id IS NULL LIMIT 20`],
    ['missing Answer Keys', `SELECT q.id FROM exam_questions q LEFT JOIN exam_answer_keys k ON k.question_id=q.id WHERE k.id IS NULL LIMIT 20`],
  ];
  for (const [name, sql] of checks) {
    const rows = await queryInterface.sequelize.query(sql, { type: QueryTypes.SELECT });
    if (rows.length) throw new Error(`${name} verification failed; sample IDs: ${rows.map((row) => row.id).join(', ')}`);
  }
  const optionColumns = await queryInterface.sequelize.query(`
    SELECT 1 FROM information_schema.columns
    WHERE table_schema=current_schema() AND table_name='exam_options' AND column_name='is_correct'
  `, { type: QueryTypes.SELECT });
  const answerSourceCheck = optionColumns.length
    ? `q.id IS NULL OR o.id IS NULL OR o.is_correct IS DISTINCT FROM TRUE`
    : 'q.id IS NULL OR o.id IS NULL';
  const answerSource = await queryInterface.sequelize.query(`
    SELECT k.question_id AS id FROM exam_answer_keys k
    LEFT JOIN exam_questions q ON q.id=k.question_id AND q.question_set_id=k.question_set_id
    LEFT JOIN exam_options o
      ON o.id=k.correct_option_id AND o.question_id=k.question_id
    WHERE ${answerSourceCheck} LIMIT 20
  `, { type: QueryTypes.SELECT });
  if (answerSource.length) throw new Error(`Answer Key source verification failed; sample question IDs: ${answerSource.map((row) => row.id).join(', ')}`);
}

async function archiveResourceCategories(queryInterface) {
  await queryInterface.sequelize.query(`
    ALTER TABLE resources
      ADD COLUMN IF NOT EXISTS legacy_category VARCHAR(255),
      ADD COLUMN IF NOT EXISTS legacy_module_id INTEGER,
      ADD COLUMN IF NOT EXISTS legacy_exam_stage VARCHAR(255),
      ADD COLUMN IF NOT EXISTS legacy_is_required BOOLEAN
  `);
  await queryInterface.sequelize.query(`
    ALTER TABLE learning_module_contents
      ADD COLUMN IF NOT EXISTS legacy_category VARCHAR(255),
      ADD COLUMN IF NOT EXISTS legacy_format VARCHAR(255),
      ADD COLUMN IF NOT EXISTS legacy_assessment_stage VARCHAR(255)
  `);

  // These partial indexes help selective archive updates on large tables. They
  // are built concurrently and are removed after their matching rows are moved.
  await ensureConcurrentIndex(queryInterface, 'idx_resources_exam_category_archive', `CREATE INDEX CONCURRENTLY idx_resources_exam_category_archive ON resources (category) WHERE category IN ('EXAMINATION','ANSWER_KEY')`);
  await ensureConcurrentIndex(queryInterface, 'idx_learning_contents_exam_category_archive', `CREATE INDEX CONCURRENTLY idx_learning_contents_exam_category_archive ON learning_module_contents (category) WHERE category IN ('EXAMINATION','ANSWER_KEY')`);

  const conflicts = await queryInterface.sequelize.query(`
    SELECT id FROM resources
    WHERE category IN ('EXAMINATION', 'ANSWER_KEY')
      AND legacy_category IS NOT NULL AND legacy_category <> category
    LIMIT 20
  `, { type: QueryTypes.SELECT });
  if (conflicts.length) throw new Error(`Resource archive fields conflict with source categories; sample IDs: ${conflicts.map((row) => row.id).join(', ')}`);

  await updateUntilDone(queryInterface, 'resources',
    `category IN ('EXAMINATION', 'ANSWER_KEY') AND legacy_category IS NULL`,
    `legacy_category=category, legacy_module_id=module_id,
     legacy_exam_stage=examination_stage, legacy_is_required=is_required,
     category=NULL, module_id=NULL, examination_stage=NULL, is_required=FALSE`);

  const contentConflicts = await queryInterface.sequelize.query(`
    SELECT id FROM learning_module_contents
    WHERE category IN ('EXAMINATION', 'ANSWER_KEY')
      AND legacy_category IS NOT NULL AND legacy_category <> category
    LIMIT 20
  `, { type: QueryTypes.SELECT });
  if (contentConflicts.length) throw new Error(`Learning content archive fields conflict with source categories; sample IDs: ${contentConflicts.map((row) => row.id).join(', ')}`);

  await updateUntilDone(queryInterface, 'learning_module_contents',
    `category IN ('EXAMINATION', 'ANSWER_KEY') AND legacy_category IS NULL`,
    `legacy_category=category, legacy_format=format,
     legacy_assessment_stage=assessment_stage,
     category=NULL, format=NULL, assessment_stage=NULL`);

  const unsupportedResourceCategories = await queryInterface.sequelize.query(`
    SELECT id FROM resources
    WHERE category IS NOT NULL
      AND category NOT IN ('PARTICIPANT_MANUAL','POWERPOINT_PRESENTATION','FACILITATOR_GUIDE')
    LIMIT 20
  `, { type: QueryTypes.SELECT });
  if (unsupportedResourceCategories.length) {
    throw new Error(`Resources have categories outside the supported material set; archive/review first. IDs: ${unsupportedResourceCategories.map((row) => row.id).join(', ')}`);
  }

  const unsupportedContentCategories = await queryInterface.sequelize.query(`
    SELECT id FROM learning_module_contents
    WHERE category IS NOT NULL
      AND category NOT IN ('PARTICIPANT_MANUAL','POWERPOINT_PRESENTATION','FACILITATOR_GUIDE')
    LIMIT 20
  `, { type: QueryTypes.SELECT });
  if (unsupportedContentCategories.length) {
    throw new Error(`Learning content has unsupported categories; archive/review first. IDs: ${unsupportedContentCategories.map((row) => row.id).join(', ')}`);
  }

  const resourceConstraint = await queryInterface.sequelize.query(
    "SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname='ck_resources_allowed_material_categories'",
    { type: QueryTypes.SELECT },
  );
  if (resourceConstraint.some((row) => /EXAMINATION|ANSWER_KEY/.test(row.definition))) {
    await queryInterface.sequelize.query('ALTER TABLE resources DROP CONSTRAINT ck_resources_allowed_material_categories');
  }
  await queryInterface.sequelize.query('ALTER TABLE resources DROP COLUMN IF EXISTS examination_stage');
  await ensureCheck(queryInterface, 'ck_resources_allowed_material_categories', 'resources',
    `category IS NULL OR category IN ('PARTICIPANT_MANUAL','POWERPOINT_PRESENTATION','FACILITATOR_GUIDE')`);

  const oldContentCheck = await queryInterface.sequelize.query(
    "SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname='ck_learning_module_contents_material_structure'",
    { type: QueryTypes.SELECT },
  );
  if (oldContentCheck.some((row) => /EXAMINATION|ANSWER_KEY/.test(row.definition))) {
    await queryInterface.sequelize.query('ALTER TABLE learning_module_contents DROP CONSTRAINT ck_learning_module_contents_material_structure');
  }
  await ensureCheck(queryInterface, 'ck_learning_module_contents_material_structure', 'learning_module_contents', `
    (category IS NULL AND format IS NULL AND assessment_stage IS NULL)
    OR (category IN ('PARTICIPANT_MANUAL','POWERPOINT_PRESENTATION','FACILITATOR_GUIDE')
      AND format IN ('PDF','VIDEO','AUDIO','LINK','PPT','PPTX')
      AND assessment_stage IS NULL
      AND ((format='LINK' AND file_id IS NULL AND content_url IS NOT NULL)
        OR (format IN ('PDF','VIDEO','AUDIO','PPT','PPTX') AND file_id IS NOT NULL AND content_url IS NULL)))
  `);
}

async function cleanupExamLegacyColumns(queryInterface) {
  await verifyExamData(queryInterface);

  const duplicateParents = await queryInterface.sequelize.query(`
    SELECT thematic_area_id AS id FROM exams
    WHERE canonical_exam_id IS NULL
    GROUP BY thematic_area_id, cycle_id HAVING COUNT(*) > 1
    LIMIT 20
  `, { type: QueryTypes.SELECT });
  if (duplicateParents.length) throw new Error('Canonical Exam scope uniqueness is not satisfied; legacy columns were retained.');

  // All source stage settings are present in exam_question_sets and the
  // per-legacy-ID mapping. Keep legacy Exam rows; only remove obsolete columns.
  await queryInterface.sequelize.query('DROP INDEX CONCURRENTLY IF EXISTS uq_exams_scope_stage_version');
  await queryInterface.sequelize.query(`
    ALTER TABLE exams
      DROP COLUMN IF EXISTS stage,
      DROP COLUMN IF EXISTS version,
      DROP COLUMN IF EXISTS total_questions,
      DROP COLUMN IF EXISTS total_marks,
      DROP COLUMN IF EXISTS pass_percentage,
      DROP COLUMN IF EXISTS is_published,
      DROP COLUMN IF EXISTS is_authorized
  `);

  // Only after every question has a verified stage Answer Key may the old
  // source of correctness be removed.
  await queryInterface.sequelize.query('DROP INDEX CONCURRENTLY IF EXISTS uq_exam_options_one_correct');
  await queryInterface.sequelize.query('ALTER TABLE exam_options DROP COLUMN IF EXISTS is_correct');
}

async function up(queryInterface) {
  await archiveResourceCategories(queryInterface);
  await cleanupExamLegacyColumns(queryInterface);
  await queryInterface.sequelize.query('DROP INDEX CONCURRENTLY IF EXISTS idx_learning_contents_exam_category_archive');
  await queryInterface.sequelize.query('DROP INDEX CONCURRENTLY IF EXISTS idx_resources_exam_category_archive');
}

async function down() {
  throw new Error('Legacy Exam fields and Resource classifications are archived; rollback must restore them from the mapping/archive in a reviewed forward migration.');
}

module.exports = { up, down, verifyExamData, archiveResourceCategories, cleanupExamLegacyColumns, BATCH_SIZE };
