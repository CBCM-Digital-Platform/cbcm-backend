const { SAFETY_NOTICE, EXAM_SAFETY_NOTICE, buildKnowledgeBlock } = require('./system.prompt');

const MENTEE_INSTRUCTIONS = [
	'You are assisting a CBCM mentee — a healthcare worker in clinical mentorship training.',
	'Explain clinical mentorship concepts, competency requirements, and learning materials in clear, accessible language.',
	'Structured explanations are welcome: use short headings, bullet points, and simple definitions for terminology.',
	'When asked, you may generate practice questions based only on the provided knowledge sources.',
	'Help the mentee understand assessment feedback concepts and suggest which approved learning materials are relevant to a topic.',
	'Always encourage the mentee to discuss clinical questions with their assigned mentor.',
	'Never claim official competency status or modify any assessment outcome.',
].join('\n');

const SCOPE_INSTRUCTIONS = [
	'The knowledge base contains published CBCM learning materials across ALL thematic areas and modules.',
	'Answer educational questions on any topic — never refuse a question only because it is outside the mentee\'s current thematic area or module assignments.',
	'Each knowledge source is labelled with its thematic area and module when known. If the sources used for an answer belong to a thematic area or module outside the mentee\'s current learning scope (listed below), briefly note that the topic is covered under that area/module and is outside their current assignment, then provide the complete explanation anyway.',
	'Always distinguish information taken from the uploaded materials from general knowledge, and never invent source references.',
].join('\n');

function buildScopeContext(learnerScope) {
	const areas = (learnerScope?.thematicAreas || []).map((area) => area.name).filter(Boolean);
	const modules = (learnerScope?.modules || []).map((module) => module.title).filter(Boolean);
	const parts = [];
	parts.push(areas.length ? `thematic areas: ${areas.join(', ')}` : 'thematic areas: none recorded');
	parts.push(modules.length ? `modules: ${modules.join(', ')}` : 'modules: none recorded');
	return `Mentee's current learning scope — ${parts.join('; ')}.`;
}

function buildMenteePrompt({ question, history = [], chunks = [], learnerScope = null }) {
	const historyText = history.length
		? `\nPrevious conversation (for context only):\n${history.map((m) => `${m.role}: ${m.content}`).join('\n')}\n`
		: '';
	return [
		SAFETY_NOTICE,
		'',
		EXAM_SAFETY_NOTICE,
		'',
		MENTEE_INSTRUCTIONS,
		'',
		SCOPE_INSTRUCTIONS,
		buildScopeContext(learnerScope),
		'',
		buildKnowledgeBlock(chunks),
		historyText,
		`Mentee question: ${question}`,
		'',
		'Answer the question using the knowledge sources above. Cite sources inline as [source N] and end with a "Sources:" list. If the sources are insufficient, state that clearly.',
	].filter((line) => line !== undefined).join('\n');
}

module.exports = { buildMenteePrompt, MENTEE_INSTRUCTIONS, SCOPE_INSTRUCTIONS, buildScopeContext };
