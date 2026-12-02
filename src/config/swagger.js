const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const swaggerJsdoc = require('swagger-jsdoc');
const env = require('./env');
const specificationPath = path.join(__dirname, '..', 'docs', 'openapi.yaml');
const examsSpecificationPath = path.join(__dirname, '..', 'docs', 'exams.openapi.yaml');
const routeDocsGlob = path.resolve(__dirname, '..', 'routes', '*.routes.js').split(path.sep).join('/');
const definition = yaml.load(fs.readFileSync(specificationPath, 'utf8'));
const examsDefinition = yaml.load(fs.readFileSync(examsSpecificationPath, 'utf8'));

for (const [route, operations] of Object.entries(examsDefinition.paths || {})) {
	definition.paths[route] = { ...(operations || {}), ...(definition.paths[route] || {}) };
	for (const [method, operation] of Object.entries(operations || {})) {
		definition.paths[route][method] = { ...(operation || {}), ...(definition.paths[route][method] || {}) };
	}
}
for (const [group, entries] of Object.entries(examsDefinition.components || {})) {
	definition.components[group] = { ...(entries || {}), ...(definition.components[group] || {}) };
}
definition.tags = [...(definition.tags || [])];
for (const tag of examsDefinition.tags || []) {
	if (!definition.tags.some((existing) => existing.name === tag.name)) definition.tags.push(tag);
}

const swaggerSpec = swaggerJsdoc({
	definition,
	apis: [routeDocsGlob],
});
const localUrl = `http://localhost:${env.PORT || 5000}`;
const publicUrl = env.PUBLIC_BASE_URL || localUrl;

swaggerSpec.servers = [
  { url: publicUrl, description: env.PUBLIC_BASE_URL ? 'Production server' : 'Current server' },
  { url: localUrl, description: 'Local development server' },
];
module.exports = { swaggerSpec };
