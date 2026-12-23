module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable('exam_submissions', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
        exam_id: { type: Sequelize.INTEGER, allowNull: false },
        mentee_id: { type: Sequelize.INTEGER, allowNull: false },
        stage: { type: Sequelize.STRING, allowNull: false },
        submitted_at: { type: Sequelize.DATE, allowNull: false },
        created_at: { type: Sequelize.DATE },
        updated_at: { type: Sequelize.DATE },
      }, { transaction });

      await queryInterface.createTable('exam_submission_answers', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
        submission_id: { type: Sequelize.INTEGER, allowNull: false },
        question_id: { type: Sequelize.INTEGER, allowNull: false },
        selected_option_id: { type: Sequelize.INTEGER, allowNull: false },
        created_at: { type: Sequelize.DATE },
        updated_at: { type: Sequelize.DATE },
      }, { transaction });

      await queryInterface.createTable('exam_submission_results', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
        submission_id: { type: Sequelize.INTEGER, allowNull: false, unique: true },
        exam_id: { type: Sequelize.INTEGER, allowNull: false },
        mentee_id: { type: Sequelize.INTEGER, allowNull: false },
        stage: { type: Sequelize.STRING, allowNull: false },
        earned_marks: { type: Sequelize.FLOAT, allowNull: false },
        total_marks: { type: Sequelize.FLOAT, allowNull: false },
        percentage: { type: Sequelize.FLOAT, allowNull: false },
        passed: { type: Sequelize.BOOLEAN, allowNull: false },
        evaluated_at: { type: Sequelize.DATE, allowNull: false },
        created_at: { type: Sequelize.DATE },
        updated_at: { type: Sequelize.DATE },
      }, { transaction });

      const fk = async (table, fields, name, referenceTable) => queryInterface.addConstraint(table, {
        fields, type: 'foreign key', name, references: { table: referenceTable, field: 'id' },
        onUpdate: 'CASCADE', onDelete: 'RESTRICT', transaction,
      });

      await fk('exam_submissions', ['exam_id'], 'fk_exam_submissions_exam_id_exams', 'exams');
      await fk('exam_submissions', ['mentee_id'], 'fk_exam_submissions_mentee_id_users', 'users');
      await fk('exam_submission_answers', ['submission_id'], 'fk_exam_submission_answers_submission_id_exam_submissions', 'exam_submissions');
      await fk('exam_submission_answers', ['question_id'], 'fk_exam_submission_answers_question_id_exam_questions', 'exam_questions');
      await fk('exam_submission_answers', ['selected_option_id'], 'fk_exam_submission_answers_option_id_exam_options', 'exam_options');
      await fk('exam_submission_results', ['submission_id'], 'fk_exam_submission_results_submission_id_exam_submissions', 'exam_submissions');
      await fk('exam_submission_results', ['exam_id'], 'fk_exam_submission_results_exam_id_exams', 'exams');
      await fk('exam_submission_results', ['mentee_id'], 'fk_exam_submission_results_mentee_id_users', 'users');

      await queryInterface.addIndex('exam_submissions', ['exam_id', 'mentee_id', 'stage'], { unique: true, name: 'uq_exam_submissions_exam_mentee_stage', transaction });
      await queryInterface.addIndex('exam_submission_answers', ['submission_id', 'question_id'], { unique: true, name: 'uq_exam_submission_answers_submission_question', transaction });
      await queryInterface.addIndex('exam_submission_results', ['exam_id', 'mentee_id', 'stage'], { unique: true, name: 'uq_exam_submission_results_exam_mentee_stage', transaction });
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      for (const [table, name] of [
        ['exam_submission_results', 'fk_exam_submission_results_mentee_id_users'],
        ['exam_submission_results', 'fk_exam_submission_results_exam_id_exams'],
        ['exam_submission_results', 'fk_exam_submission_results_submission_id_exam_submissions'],
        ['exam_submission_answers', 'fk_exam_submission_answers_option_id_exam_options'],
        ['exam_submission_answers', 'fk_exam_submission_answers_question_id_exam_questions'],
        ['exam_submission_answers', 'fk_exam_submission_answers_submission_id_exam_submissions'],
        ['exam_submissions', 'fk_exam_submissions_mentee_id_users'],
        ['exam_submissions', 'fk_exam_submissions_exam_id_exams'],
      ]) await queryInterface.removeConstraint(table, name, { transaction });
      await queryInterface.dropTable('exam_submission_results', { transaction });
      await queryInterface.dropTable('exam_submission_answers', { transaction });
      await queryInterface.dropTable('exam_submissions', { transaction });
    });
  },
};
