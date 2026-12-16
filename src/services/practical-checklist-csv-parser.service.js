const { parse } = require('csv-parse/sync');
const AppError = require('../errors/app-error');

const REQUIRED_HEADERS = Object.freeze([
	'item_number',
	'assessment_criteria',
	'is_required',
	'is_critical',
]);
const OPTIONAL_HEADERS = Object.freeze(['max_score']);
const MAX_CHECKLIST_ITEMS = 5000;

function validationError(details) {
	return new AppError(
		'CSV practical checklist validation failed.',
		400,
		'CHECKLIST_IMPORT_VALIDATION_ERROR',
		details,
	);
}

function parseRecords(text) {
	try {
		return parse(text, {
			bom: true,
			skip_empty_lines: true,
			relax_column_count: false,
			skip_records_with_error: false,
			max_record_size: 10000,
		});
	} catch (error) {
		const row = Number(error.lines || error.line || 1);
		throw validationError([{ row, field: 'row', message: `Malformed CSV row: ${error.message}` }]);
	}
}

function normalizeHeaders(rawHeaders) {
	const headers = rawHeaders.map((header) => String(header ?? '').trim().toLowerCase());
	const details = [];
	const seen = new Set();
	for (const header of headers) {
		if (!header) details.push({ row: 1, field: 'header', message: 'Header names must not be empty.' });
		if (seen.has(header)) details.push({ row: 1, field: header, message: `Duplicate header "${header}" is not allowed.` });
		seen.add(header);
	}
	const supported = new Set([...REQUIRED_HEADERS, ...OPTIONAL_HEADERS]);
	for (const header of REQUIRED_HEADERS) {
		if (!seen.has(header)) details.push({ row: 1, field: header, message: `Required header is missing: ${header}.` });
	}
	for (const header of headers) {
		if (header && !supported.has(header)) details.push({ row: 1, field: header, message: `Unsupported header: ${header}.` });
	}
	if (details.length) throw validationError(details);
	return headers;
}

function parseBoolean(value, field, row, details) {
	const normalized = String(value ?? '').trim().toLowerCase();
	if (['true', 'yes', 'y', '1'].includes(normalized)) return true;
	if (['false', 'no', 'n', '0'].includes(normalized)) return false;
	details.push({ row, field, message: `${field} must be true/false, yes/no, or 1/0.` });
	return false;
}

function parsePracticalChecklistCsv(buffer) {
	const text = Buffer.from(buffer || '').toString('utf8');
	if (text.includes('\uFFFD') || text.includes('\0')) {
		throw validationError([{ row: 1, field: 'file', message: 'The CSV file must contain valid UTF-8 text.' }]);
	}
	if (!text.trim()) throw validationError([{ row: 1, field: 'file', message: 'The CSV file contains no data.' }]);

	const records = parseRecords(text);
	if (!records.length || !records[0]?.length) {
		throw validationError([{ row: 1, field: 'header', message: 'CSV headers are required.' }]);
	}
	const headers = normalizeHeaders(records[0]);
	const columnIndex = Object.fromEntries(headers.map((header, index) => [header, index]));
	const details = [];
	const rows = [];
	const seenNumbers = new Set();

	if (records.length - 1 > MAX_CHECKLIST_ITEMS) {
		throw validationError([{
			row: MAX_CHECKLIST_ITEMS + 2,
			field: 'file',
			message: `The CSV cannot contain more than ${MAX_CHECKLIST_ITEMS} checklist items.`,
		}]);
	}

	for (let recordIndex = 1; recordIndex < records.length; recordIndex += 1) {
		const record = records[recordIndex];
		const row = recordIndex + 1;
		const itemNumberText = String(record[columnIndex.item_number] ?? '').trim();
		const itemNumber = Number(itemNumberText);
		const assessmentCriteria = String(record[columnIndex.assessment_criteria] ?? '').trim();
		const isRequired = parseBoolean(record[columnIndex.is_required], 'is_required', row, details);
		const isCritical = parseBoolean(record[columnIndex.is_critical], 'is_critical', row, details);
		if (!itemNumberText || !Number.isSafeInteger(itemNumber) || itemNumber < 1) {
			details.push({ row, field: 'item_number', message: 'Item number must be a positive integer.' });
		} else if (seenNumbers.has(itemNumber)) {
			details.push({ row, field: 'item_number', message: `Duplicate item number "${itemNumber}".` });
		} else {
			seenNumbers.add(itemNumber);
		}
		if (!assessmentCriteria) {
			details.push({ row, field: 'assessment_criteria', message: 'Assessment criteria must not be empty.' });
		}
		if (columnIndex.max_score !== undefined) {
			const maxScoreText = String(record[columnIndex.max_score] ?? '').trim();
			if (maxScoreText) {
				const maxScore = Number(maxScoreText);
				if (!Number.isSafeInteger(maxScore) || maxScore < 0 || maxScore > 4) {
					details.push({ row, field: 'max_score', message: 'max_score must be an integer from 0 to 4.' });
				}
			}
		}

		if (!details.some((detail) => detail.row === row)) {
			rows.push({
				item_number: itemNumber,
				item_text: assessmentCriteria,
				sort_order: itemNumber,
				is_required: isRequired,
				is_critical: isCritical,
			});
		}
	}

	if (records.length === 1) {
		details.push({ row: 2, field: 'file', message: 'The CSV must contain at least one checklist item.' });
	}
	if (details.length) throw validationError(details.slice(0, 500));
	if (!rows.length) {
		throw validationError([{ row: 2, field: 'file', message: 'The CSV contains no valid checklist items.' }]);
	}
	rows.sort((left, right) => left.item_number - right.item_number);
	return rows;
}

module.exports = {
	REQUIRED_HEADERS,
	OPTIONAL_HEADERS,
	MAX_CHECKLIST_ITEMS,
	parsePracticalChecklistCsv,
};
