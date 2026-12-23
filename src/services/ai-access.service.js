const Role = require('../enums/role.enum');
const resourcesRepository = require('../repositories/resources.repository');

// Resolves the retrieval scope for the AI assistant.
//
// Global learning retrieval policy: mentees may retrieve ALL published and
// authorized learning materials across every thematic area and module —
// allowedThematicAreaIds is null (unrestricted) for them. Their current
// thematic-area/module assignments are still resolved into `learnerScope` so
// the assistant can note when an answer draws on material outside the
// mentee's current learning scope.
//
// Access control is enforced in the backend retrieval layer (SQL filters),
// never by prompt instructions. Confidential scopes are still excluded:
//   - access_scope='mentors' documents (e.g. FACILITATOR_GUIDE) stay hidden
//     from mentees;
//   - access_scope='facility_admins' documents stay admin-only;
//   - examination content is excluded for every role.
//
// Returns { accessScope, allowedThematicAreaIds, learnerScope }:
//   - accessScope maps onto ai_documents.access_scope (existing contract);
//   - allowedThematicAreaIds restricts documents pinned to a thematic area;
//     null means unrestricted, an array restricts to those areas plus
//     area-less global documents;
//   - learnerScope (mentees only) carries { thematicAreas, modules } names
//     for prompt-level scope awareness.
async function resolveRetrievalScope(user) {
	const role = String(user?.role || '').toLowerCase();
	switch (role) {
		case Role.MENTEE:
			return {
				accessScope: 'mentees',
				allowedThematicAreaIds: null,
				learnerScope: await resourcesRepository.getMenteeLearningScope(user.id),
			};
		case Role.MENTOR:
			return {
				accessScope: 'mentors',
				allowedThematicAreaIds: await resourcesRepository.listActiveMentorThematicAreaIds(user.id),
				learnerScope: null,
			};
		case Role.FACILITY_ADMIN:
			return {
				accessScope: 'facility_admins',
				allowedThematicAreaIds: user.facility_id
					? await resourcesRepository.listFacilityThematicAreaIds(user.facility_id)
					: [],
				learnerScope: null,
			};
		case Role.ADMIN:
			return { accessScope: 'all', allowedThematicAreaIds: null, learnerScope: null };
		default:
			return { accessScope: 'all', allowedThematicAreaIds: [], learnerScope: null };
	}
}

module.exports = { resolveRetrievalScope };
