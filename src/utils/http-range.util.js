const AppError = require('../errors/app-error');

function rangeError(message, code) {
	return new AppError(message, 400, code);
}

function parseByteRangeHeader(value) {
	if (value === undefined || value === null) return null;

	const header = String(value).trim();
	if (header.includes(',')) {
		throw rangeError('Multiple byte ranges are not supported.', 'MULTIPLE_RANGES_UNSUPPORTED');
	}

	const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
	if (!match || (!match[1] && !match[2])) {
		throw rangeError('The Range header is malformed.', 'RANGE_INVALID');
	}

	if (!match[1]) return { type: 'suffix', length: BigInt(match[2]) };
	const start = BigInt(match[1]);
	if (!match[2]) return { type: 'open', start };
	return { type: 'bounded', start, end: BigInt(match[2]) };
}

function unsatisfiableRange(size) {
	const error = new AppError('The requested byte range is not satisfiable.', 416, 'RANGE_NOT_SATISFIABLE');
	error.rangeSize = size;
	return error;
}

function resolveByteRange(range, size) {
	if (!range) return null;
	if (!Number.isSafeInteger(size) || size < 0) {
		throw new AppError('The stored file size is invalid.', 500, 'STORAGE_ERROR');
	}

	const total = BigInt(size);
	if (size === 0) throw unsatisfiableRange(size);

	let start;
	let end;
	if (range.type === 'suffix') {
		if (range.length === 0n) throw unsatisfiableRange(size);
		start = range.length >= total ? 0n : total - range.length;
		end = total - 1n;
	} else {
		start = range.start;
		end = range.type === 'open' || range.end >= total ? total - 1n : range.end;
		if (start >= total || end < start) throw unsatisfiableRange(size);
	}

	return {
		start: Number(start),
		end: Number(end),
		totalSize: size,
		sizeBytes: Number(end - start + 1n),
	};
}

function formatByteRangeHeader(range) {
	if (range.type === 'suffix') return `bytes=-${range.length}`;
	if (range.type === 'open') return `bytes=${range.start}-`;
	return `bytes=${range.start}-${range.end}`;
}

function parseContentRangeHeader(value) {
	const match = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(String(value || '').trim());
	if (!match) return null;
	const start = Number(match[1]);
	const end = Number(match[2]);
	const totalSize = Number(match[3]);
	if (![start, end, totalSize].every(Number.isSafeInteger)
		|| start < 0 || end < start || totalSize < 0 || end >= totalSize) {
		return null;
	}
	return { start, end, totalSize, sizeBytes: end - start + 1 };
}

function parseUnsatisfiedContentRangeHeader(value) {
	const match = /^bytes\s+\*\/(\d+)$/i.exec(String(value || '').trim());
	if (!match) return null;
	const size = Number(match[1]);
	return Number.isSafeInteger(size) && size >= 0 ? size : null;
}

module.exports = {
	parseByteRangeHeader,
	resolveByteRange,
	formatByteRangeHeader,
	parseContentRangeHeader,
	parseUnsatisfiedContentRangeHeader,
	unsatisfiableRange,
};
