const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const LearningMaterialCategory = require('../../src/enums/learning-material-category.enum');
const LearningMaterialFormat = require('../../src/enums/learning-material-format.enum');
const {
	isMaterialFormatCompatible,
} = require('../../src/constants/learning-material-formats.constants');
const resourceValidator = require('../../src/validators/resources.validator');

describe('practical checklists are not learning resource categories', () => {
	const category = 'PRACTICAL_ASSESSMENT';

	it('does not expose the category in supported learning material categories', () => {
		assert.equal(Object.values(LearningMaterialCategory).includes(category), false);
		assert.equal(isMaterialFormatCompatible(category, LearningMaterialFormat.PDF), false);
	});

	it('rejects the category for resource creation, update, and filtering', () => {
		assert.throws(
			() => resourceValidator.validateCreate({
				title: 'Practical Checklist',
				type: 'pdf',
				category,
				thematic_area_id: 1,
				module_id: 2,
				file_id: 3,
			}),
			/category must be one of/,
		);
		assert.throws(
			() => resourceValidator.validateUpdate(
				{ category },
				{ category: LearningMaterialCategory.POWERPOINT_PRESENTATION, module_id: 2 },
			),
			/category must be one of/,
		);
		assert.throws(
			() => resourceValidator.validateList({ category }),
			/category must be one of/,
		);
	});
});
