'use strict';

const { QueryTypes } = require('sequelize');

const BATCH_SIZE = 500;

async function runBatch(queryInterface, sql) {
  return queryInterface.sequelize.transaction((transaction) => queryInterface.sequelize.query(sql, {
    bind: [BATCH_SIZE], transaction, type: QueryTypes.SELECT,
  }));
}

async function backfillUntilDone(queryInterface, sql) {
  while ((await runBatch(queryInterface, sql)).length > 0) {
    // Each batch commits independently. Re-running only selects rows that are
    // still unmapped, so a timeout safely resumes from the remaining IDs.
  }
}

const QUESTION_BATCH = `
  WITH batch AS (
    SELECT q.id
    FROM exam_questions q
    JOIN exam_legacy_parent_mappings m ON m.legacy_exam_id = q.exam_id
    WHERE q.question_set_id IS NULL AND m.question_set_id IS NOT NULL
    ORDER BY q.id
    LIMIT $1
  )
  UPDATE exam_questions q
  SET question_set_id = m.question_set_id
  FROM batch b, exam_legacy_parent_mappings m
  WHERE q.id = b.id AND m.legacy_exam_id = q.exam_id
    AND m.question_set_id IS NOT NULL
  RETURNING q.id
`;

const SUBMISSION_BATCH = `
  WITH batch AS (
    SELECT x.id
    FROM exam_submissions x
    JOIN exam_legacy_parent_mappings m
      ON m.legacy_exam_id = x.exam_id
     AND m.stage = CASE
       WHEN UPPER(REPLACE(x.stage, ' ', '_')) IN ('PRETEST', 'PRE_TEST') THEN 'PRE_TEST'
       WHEN UPPER(REPLACE(x.stage, ' ', '_')) = 'POST_TEST' THEN 'POST_TEST'
       ELSE UPPER(REPLACE(x.stage, ' ', '_')) END
    WHERE x.question_set_id IS NULL AND m.question_set_id IS NOT NULL
    ORDER BY x.id
    LIMIT $1
  )
  UPDATE exam_submissions x
  SET question_set_id = m.question_set_id, stage = m.stage
  FROM batch b, exam_legacy_parent_mappings m
  WHERE x.id = b.id AND m.legacy_exam_id = x.exam_id
    AND m.stage = CASE
      WHEN UPPER(REPLACE(x.stage, ' ', '_')) IN ('PRETEST', 'PRE_TEST') THEN 'PRE_TEST'
      WHEN UPPER(REPLACE(x.stage, ' ', '_')) = 'POST_TEST' THEN 'POST_TEST'
      ELSE UPPER(REPLACE(x.stage, ' ', '_')) END
  RETURNING x.id
`;

const RESULT_BATCH = SUBMISSION_BATCH
  .replaceAll('exam_submissions', 'exam_submission_results');

const ANSWER_KEY_BATCH = `
  WITH batch AS (
    SELECT q.id
    FROM exam_questions q
    WHERE q.question_set_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM exam_answer_keys k WHERE k.question_id = q.id)
    ORDER BY q.id
    LIMIT $1
  )
  INSERT INTO exam_answer_keys
    (question_set_id, question_id, correct_option_id, created_at, updated_at)
  SELECT q.question_set_id, q.id, o.id, COALESCE(o.created_at, NOW()), COALESCE(o.updated_at, NOW())
  FROM batch b
  JOIN exam_questions q ON q.id = b.id
  JOIN exam_options o ON o.question_id = q.id AND o.is_correct = TRUE
  ON CONFLICT (question_id) DO NOTHING
  RETURNING question_id
`;

async function assertQuestionKeysValid(queryInterface) {
  const invalid = await queryInterface.sequelize.query(`
    SELECT q.id
    FROM exam_questions q
    LEFT JOIN exam_options o ON o.question_id = q.id
    GROUP BY q.id
    HAVING COUNT(o.id) FILTER (WHERE o.is_correct = TRUE) <> 1
    LIMIT 20
  `, { type: QueryTypes.SELECT });
  if (invalid.length) {
    throw new Error(`Questions must each have exactly one correct option before Answer Key copy; sample IDs: ${invalid.map((row) => row.id).join(', ')}`);
  }

  const mismatched = await queryInterface.sequelize.query(`
    SELECT k.question_id
    FROM exam_answer_keys k
    LEFT JOIN exam_questions q
      ON q.id = k.question_id AND q.question_set_id = k.question_set_id
    LEFT JOIN exam_options o
      ON o.id = k.correct_option_id AND o.question_id = k.question_id AND o.is_correct = TRUE
    WHERE q.id IS NULL OR o.id IS NULL
    LIMIT 20
  `, { type: QueryTypes.SELECT });
  if (mismatched.length) {
    throw new Error(`Existing Answer Key rows conflict with source correctness data; sample question IDs: ${mismatched.map((row) => row.question_id).join(', ')}`);
  }
}

async function assertNoUnmapped(queryInterface, table) {
  const rows = await queryInterface.sequelize.query(
    `SELECT id FROM ${table} WHERE question_set_id IS NULL ORDER BY id LIMIT 20`,
    { type: QueryTypes.SELECT },
  );
  if (rows.length) throw new Error(`${table} contains records without a stage question set: ${rows.map((row) => row.id).join(', ')}`);
}

async function up(queryInterface) {
  await backfillUntilDone(queryInterface, QUESTION_BATCH);
  await assertNoUnmapped(queryInterface, 'exam_questions');

  await backfillUntilDone(queryInterface, SUBMISSION_BATCH);
  await backfillUntilDone(queryInterface, RESULT_BATCH);
  await assertNoUnmapped(queryInterface, 'exam_submissions');
  await assertNoUnmapped(queryInterface, 'exam_submission_results');

  await assertQuestionKeysValid(queryInterface);
  await backfillUntilDone(queryInterface, ANSWER_KEY_BATCH);
  await assertQuestionKeysValid(queryInterface);

  const missingKeys = await queryInterface.sequelize.query(`
    SELECT q.id FROM exam_questions q
    LEFT JOIN exam_answer_keys k ON k.question_id = q.id
    WHERE k.id IS NULL
    ORDER BY q.id LIMIT 20
  `, { type: QueryTypes.SELECT });
  if (missingKeys.length) throw new Error(`Answer Key backfill is incomplete for questions: ${missingKeys.map((row) => row.id).join(', ')}`);
}

async function down() {
  throw new Error('Question-set and Answer Key data has been backfilled; preserve it and use a reviewed forward migration.');
}

module.exports = {
  up,
  down,
  BATCH_SIZE,
  QUESTION_BATCH,
  SUBMISSION_BATCH,
  RESULT_BATCH,
  ANSWER_KEY_BATCH,
  backfillUntilDone,
  assertQuestionKeysValid,
};
