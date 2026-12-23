const AppError = require('../errors/app-error');
const repository = require('../repositories/certificates.repository');
const { canAccessFacility, canAccessUser, SYSTEM_ADMIN_ROLES, FACILITY_ADMIN_ROLES } = require('../constants/roles.constants');
const storage = require('../providers/storage.provider');
const { sequelize, User, CertificateTemplate, Assignment } = require('../models');
const assessmentsService = require('./assessments.service');
const notificationService = require('./notifications.service');
const { logActivity } = require('../utils/activity-logger.util');

async function checkEligibility(menteeId, cycleId, thematicAreaId, actor) {
	// Validate mentee
	const mentee = await User.findByPk(menteeId);
	if (!mentee) throw new AppError('Mentee was not found.', 404, 'MENTEE_NOT_FOUND');
	if (mentee.role !== 'mentee') throw new AppError('Selected user is not a mentee.', 400, 'INVALID_ROLE');

	// Mentee can only check their own eligibility
	if (actor && actor.role === 'mentee' && Number(actor.id) !== Number(menteeId)) {
		throw new AppError('You can only check your own certificate eligibility.', 403, 'FORBIDDEN');
	}

	// Authorization for facility admin
	if (actor && actor.role === 'facility_admin' && !canAccessUser(actor, mentee)) {
		throw new AppError('You can only issue certificates for mentees within your facility.', 403, 'FORBIDDEN');
	}

	// Find eligible assessment
	const assessment = await repository.findEligibleAssessment(menteeId, cycleId, thematicAreaId);
	if (!assessment) {
		return {
			eligible: false,
			reason: 'No finalized or reviewed assessment found for this mentee, cycle, and thematic area.',
		};
	}
	const assessmentEligibility = await assessmentsService.getCertificateEligibility(assessment.id, actor);
	if (!assessmentEligibility.eligible_for_certificate) {
		return {
			eligible: false,
			reason: assessmentEligibility.unmet_requirements.join(' '),
			assessmentEligibility,
		};
	}

	// Check for existing active certificate
	const existingCertificate = await repository.findActiveCertificate(menteeId, cycleId, thematicAreaId);
	if (existingCertificate) {
		return {
			eligible: false,
			reason: 'An active certificate already exists for this mentee, cycle, and thematic area.',
			existingCertificate,
		};
	}

	return {
		eligible: true,
		assessment,
		assessmentEligibility,
	};
}

async function issueCertificate(payload, actor, { eligibility: providedEligibility, scopeLockHeld = false, transaction: lockTransaction } = {}) {
	const { mentee_id, cycle_id, thematic_area_id, template_id } = payload;

	// Manual issuance serializes per certificate scope: take the advisory lock
	// before any eligibility/existing-certificate read or write and hold it
	// until this transaction commits. Automatic issuance already holds the
	// same lock on its own transaction (scopeLockHeld) — re-acquiring it on a
	// different pooled connection would deadlock.
	if (!scopeLockHeld) {
		return sequelize.transaction(async (transaction) => {
			await acquireCertificateScopeLock({ mentee_id, cycle_id, thematic_area_id }, transaction);
			return issueCertificate(payload, actor, { eligibility: providedEligibility, scopeLockHeld: true, transaction });
		});
	}

	// Check eligibility first; existing active certificates are treated as reissue cases.
	// providedEligibility may be a checkEligibility result ({ eligible }) or an
	// assessment eligibility result ({ eligible_for_certificate }).
	const eligibility = providedEligibility || await module.exports.checkEligibility(mentee_id, cycle_id, thematic_area_id, actor);
	const isEligible = eligibility.eligible ?? eligibility.eligible_for_certificate;
	if (!isEligible) {
		const reason = eligibility.reason
			|| (eligibility.unmet_requirements || []).join(' ')
			|| 'Certificate eligibility requirements are not met.';
		const isReissue = reason.includes('active certificate already exists');
		if (!isReissue) {
			throw new AppError(reason, 409, 'INELIGIBLE');
		}
	}

	// Validate template if provided
	let template = null;
	if (template_id) {
		template = await CertificateTemplate.findByPk(template_id);
		if (!template) throw new AppError('Certificate template not found.', 404, 'TEMPLATE_NOT_FOUND');
	}

	// Get mentee name for snapshot
	const mentee = await User.findByPk(mentee_id);
	const menteeNameSnapshot = mentee.full_name || mentee.email || 'Unknown';

	// Calculate version (increment if reissuing)
	const existing = await repository.findActiveCertificate(mentee_id, cycle_id, thematic_area_id);
	const version = existing ? existing.version + 1 : 1;

	// Create certificate record
	const certificateData = {
		mentee_id,
		cycle_id,
		thematic_area_id,
		template_id: template_id || null,
		mentee_name_snapshot: menteeNameSnapshot,
		status: 'issued',
		pdf_url: null, // Will be set after PDF generation
		issued_by: actor.id,
		issued_at: new Date(),
		version,
	};

	// Create, update, and read back the certificate inside the lock-holding
	// transaction so the issuance commits atomically with the lock scope.
	const certificate = await repository.create(certificateData, { transaction: lockTransaction });

	// Generate a minimal PDF and store it via the storage provider
	let stored = null;
	let storageProvider = null;
	try {
		const pdfBuffer = Buffer.from(
			'%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>\nendobj\n4 0 obj\n<< /Length 44 >>\nstream\nBT /F1 12 Tf 100 700 Td (Certificate) Tj ET\nendstream\nendobj\nxref\n0 5\n0000000000 65535 f \n0000000009 0000000058 0000000115 0000000178 0000000224 \ntrailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n284\n%%EOF\n'
		);
		storageProvider = storage.getStorageProvider();
		stored = await storageProvider.store({ body: pdfBuffer, mimeType: 'application/pdf', context: 'certificates' });
	} catch (error) {
		await repository.destroy(certificate.id, { transaction: lockTransaction }).catch(() => {});
		throw new AppError('Unable to generate or store the certificate PDF.', 500, 'PDF_GENERATION_FAILED');
	}

	await repository.update(certificate.id, {
		pdf_url: stored.storageKey,
		pdf_storage_provider: storageProvider?.name || stored.provider || null,
		pdf_resource_type: stored.resourceType || null,
	}, { transaction: lockTransaction });

	const issued = await repository.findById(certificate.id, { transaction: lockTransaction });
	let assignments = [];
	try {
		assignments = await Assignment.findAll({
			where: { mentee_id, cycle_id, status: 'assigned' },
			attributes: ['id', 'mentor_id', 'facility_id', 'thematic_area_id'],
		});
	} catch (error) {
		console.error(`Unable to resolve certificate recipients for ${certificate.id}:`, error.message);
	}
	const matchingAssignments = assignments.filter((assignment) => (
		Number(assignment.thematic_area_id) === Number(certificate.thematic_area_id)
	));
	await notificationService.publishEventSafely({
		eventType: 'certificate.issued',
		eventKey: `certificate:${certificate.id}:issued`,
		referenceType: 'certificate',
		referenceId: certificate.id,
		menteeId: certificate.mentee_id,
		assignmentId: matchingAssignments.length === 1 ? matchingAssignments[0].id : null,
		thematicAreaId: certificate.thematic_area_id,
		cycleId: certificate.cycle_id,
		userIds: [mentee_id, ...assignments.map((assignment) => assignment.mentor_id)],
		facilityIds: [mentee.facility_id, ...assignments.map((assignment) => assignment.facility_id)],
	});
	return issued;
}

// Serializes certificate issuance per scope (mentee + cycle + thematic area)
// for both the manual POST /certificates path and automatic issuance after
// assessment finalization. Certificates keep versioned history — a reissue
// adds version+1 while older rows stay 'issued' — so a partial unique index
// on active rows would break reissue. A transaction-scoped advisory lock is
// the concurrency guard instead; it is held until the lock-holding
// transaction commits, so a second attempt blocks and then observes the
// committed certificate.
async function acquireCertificateScopeLock(scope, transaction) {
	if (sequelize.getDialect() !== 'postgres') return;
	const key = `certificate-issuance:${scope.mentee_id}:${scope.cycle_id}:${scope.thematic_area_id}`;
	await sequelize.query(
		'SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))',
		{ replacements: { key }, transaction }
	);
}

// Issues a certificate for a just-finalized assessment when the assessment's
// own eligibility evaluation passes. Unlike issueCertificate, an existing
// active certificate is reported instead of creating a new version, and an
// ineligible assessment is reported instead of throwing — finalization uses
// this as a best-effort follow-up while POST /certificates remains the
// authorized manual issuance/recovery path.
async function issueCertificateForAssessment(assessment, actor) {
	if (!assessment?.id) {
		throw new AppError('Assessment is required for certificate issuance.', 400, 'VALIDATION_ERROR');
	}

	return sequelize.transaction(async (transaction) => {
		await acquireCertificateScopeLock(assessment, transaction);

		const eligibility = await assessmentsService.getCertificateEligibility(assessment.id, actor);
		const result = {
			assessment_id: Number(assessment.id),
			eligible: Boolean(eligibility.eligible_for_certificate),
			eligibility_status: eligibility.eligibility_status ?? null,
			unmet_requirements: eligibility.unmet_requirements || [],
			certificate_id: null,
		};
		if (!eligibility.eligible_for_certificate) {
			return { status: 'not_eligible', issued: false, ...result };
		}

		const existing = await repository.findActiveCertificate(
			assessment.mentee_id,
			assessment.cycle_id,
			assessment.thematic_area_id
		);
		if (existing) {
			return { status: 'already_exists', issued: false, ...result, certificate_id: existing.id ?? null };
		}

		const certificate = await module.exports.issueCertificate({
			mentee_id: assessment.mentee_id,
			cycle_id: assessment.cycle_id,
			thematic_area_id: assessment.thematic_area_id,
		}, actor, { eligibility, scopeLockHeld: true, transaction });

		// Automatic issuance is system-triggered by assessment finalization.
		// issued_by stays the finalizing actor (the initiating actor); this
		// log entry is what distinguishes it from a manual POST /certificates
		// issuance, which intentionally keeps its existing audit behavior.
		await logActivity({
			actorId: actor?.id ?? null,
			action: 'certificate.auto_issued',
			entityType: 'certificate',
			entityId: certificate.id ?? null,
			facilityId: assessment.facility_id ?? null,
			outcome: 'success',
			metadata: {
				trigger: 'assessment_finalization',
				assessment_id: Number(assessment.id),
				initiated_by: actor?.id ?? null,
				actor_role: actor?.role ?? null,
				certificate_version: certificate.version ?? null,
			},
		});

		return { status: 'issued', issued: true, ...result, certificate_id: certificate.id ?? null };
	});
}

async function listCertificates(filters = {}, actor) {
	const where = {};

	// Enforce facility scope for Facility Admin
	if (actor && actor.role === 'facility_admin') {
		if (!actor.facility_id) {
			throw new AppError('Facility administrator must be assigned to a facility.', 403, 'FORBIDDEN');
		}
		// Need to filter by mentee's facility - this requires a join
		// For now, return all and filter in application
	}

	if (filters.mentee_id) where.mentee_id = filters.mentee_id;
	if (filters.cycle_id) where.cycle_id = filters.cycle_id;
	if (filters.thematic_area_id) where.thematic_area_id = filters.thematic_area_id;
	if (filters.status) where.status = filters.status;

	const { page = 1, limit = 20 } = filters;
	const { count, rows } = await repository.findMany(where, { page, limit });

	// Filter by facility for facility admins
	let filteredRows = rows;
	if (actor && actor.role === 'facility_admin' && actor.facility_id) {
		filteredRows = rows.filter((cert) => cert.mentee.facility_id === actor.facility_id);
	}

	return {
		items: filteredRows,
		total: filteredRows.length,
		page: Number(page),
		limit: Number(limit),
		totalPages: Math.max(1, Math.ceil(filteredRows.length / limit)),
	};
}

async function getCertificate(id, actor) {
	const certificate = await repository.findById(id);
	if (!certificate) throw new AppError('Certificate not found.', 404, 'CERTIFICATE_NOT_FOUND');

	// Authorization check
	if (actor && actor.role === 'facility_admin' && !canAccessFacility(actor, certificate.mentee.facility_id)) {
		throw new AppError('You do not have permission to access this certificate.', 403, 'FORBIDDEN');
	}
	if (actor && actor.role === 'mentee' && certificate.mentee_id !== actor.id) {
		throw new AppError('You can only view your own certificates.', 403, 'FORBIDDEN');
	}

	return certificate;
}

async function revokeCertificate(id, actor) {
	const certificate = await repository.findById(id);
	if (!certificate) throw new AppError('Certificate not found.', 404, 'CERTIFICATE_NOT_FOUND');

	// Authorization check
	if (!SYSTEM_ADMIN_ROLES.includes(actor.role) && !FACILITY_ADMIN_ROLES.includes(actor.role)) {
		throw new AppError('Only administrators can revoke certificates.', 403, 'FORBIDDEN');
	}
	if (actor.role === 'facility_admin' && !canAccessFacility(actor, certificate.mentee.facility_id)) {
		throw new AppError('You can only revoke certificates at your facility.', 403, 'FORBIDDEN');
	}

	await repository.update(id, { status: 'revoked' });
	return { message: 'Certificate revoked successfully.' };
}

module.exports = {
	checkEligibility,
	issueCertificate,
	issueCertificateForAssessment,
	listCertificates,
	getCertificate,
	revokeCertificate,
};
