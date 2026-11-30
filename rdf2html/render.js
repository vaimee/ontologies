const fs = require('fs');
const path = require('path');
const sttl = require('sttl');
const urdf = require('urdf');
const { describe, buildSite } = require('./site');

const repoRoot = path.resolve(__dirname, '..');
const siteRoot = path.join(repoRoot, 'public');
const templateURI = 'http://vaimee.com/template#ontology';
const ontologySourcePattern = /\.ttl$/;

const tpl = fs.readFileSync(path.join(__dirname, 'vaimee.rq'), 'utf-8');
const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, 'catalog.json'), 'utf-8'));

sttl.register(tpl);
sttl.connect(q => {
    return urdf.query(q)
    .then(b => ({
        results: {
            bindings: b
        }
    }));
});

const ontologies = findOntologies(repoRoot);

console.log('Rendering ontology documentation...');
const promiseChain = ontologies.reduce((p, ontology) => {
    return p
        .then(() => render(ontology))
        .then(() => urdf.clear());
}, Promise.resolve());

promiseChain
    .then(() => buildSite({ repoRoot, siteRoot, ontologies, catalog, prefixes: collectPrefixes(ontologies) }))
    .then(() => console.log('Static site generated in', path.relative(repoRoot, siteRoot)))
    .catch((e) => {
        console.error('Error while rendering ontology documentation:', e);
        process.exitCode = 1;
    });


function render(ontology) {
    let ttl = withRenderingMetadata(fs.readFileSync(ontology.source, 'UTF-8'), ontology);
    return Promise.resolve()
    .then(() => urdf.load(ttl, { format: 'text/turtle' }))
    .then(() => sttl.callTemplate(templateURI))
    .then(html => fs.writeFileSync(ontology.html, html))
    .then(_ => console.log('File', path.relative(repoRoot, ontology.html), 'generated'))
    .then(() => describe(urdf, ontology, iri => ownerOf(iri) === ontology))
    .then(({ version, terms }) => {
        ontology.version = version;
        ontology.terms = terms;
    })
    .catch((e) => {
        console.error('Error while rendering ' + path.relative(repoRoot, ontology.source) + ': ' + e);
        process.exitCode = 1;
    });
}

function findOntologies(root) {
    return fs.readdirSync(root, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .filter(entry => !entry.name.startsWith('.') && !['rdf2html', 'public', 'site'].includes(entry.name))
        .flatMap(entry => {
            const dir = path.join(root, entry.name);
            return fs.readdirSync(dir)
                .filter(file => ontologySourcePattern.test(file))
                .filter(file => isOntologyFile(path.join(dir, file)))
                .map(file => {
                    const source = path.join(dir, file);
                    const html = source.replace(/\.ttl$/, '.html');

                    return {
                        name: entry.name,
                        source,
                        html,
                        namespace: getOntologyNamespace(source),
                        title: getOntologyTitle(source, entry.name),
                        abstract: getOntologyAbstract(source),
                        publicSource: `${entry.name}/${file}`
                    };
                });
        })
        .sort((a, b) => a.name.localeCompare(b.name));
}

function getOntologyAbstract(source) {
    const rdf = fs.readFileSync(source, 'UTF-8');
    const namespace = getOntologyNamespace(source);
    const ontologyBlock = getOntologyBlock(rdf, namespace);

    return firstMatch(ontologyBlock, [
        /dct(?:erms?)?:abstract\s+"([^"]+)"/,
        /dct(?:erms?)?:description\s+"([^"]+)"/,
        /rdfs:comment\s+"([^"]+)"/,
    ]) || '';
}

function getOntologyTitle(source, name) {
    const rdf = fs.readFileSync(source, 'UTF-8');
    const namespace = getOntologyNamespace(source);
    const ontologyBlock = getOntologyBlock(rdf, namespace);

    return firstMatch(ontologyBlock, [
        /owl:title\s+"([^"]+)"/,
        /dct(?:erms?)?:title\s+"([^"]+)"/,
        /rdfs:label\s+"([^"]+)"/,
    ]) || titleFromName(name);
}

function isOntologyFile(source) {
    const rdf = fs.readFileSync(source, 'UTF-8');

    return /(?:rdf:type|\ba)\s+owl:Ontology/.test(rdf);
}

function getOntologyNamespace(source) {
    const rdf = fs.readFileSync(source, 'UTF-8');
    const ontologyMatch = rdf.match(/<([^>]+)>\s+(?:rdf:type|a)\s+owl:Ontology/);
    const prefixMatch = rdf.match(/@prefix\s+[^:]+:\s+<([^>]+)>\s*\./);

    if (ontologyMatch) {
        return ontologyMatch[1];
    }

    if (prefixMatch) {
        return prefixMatch[1];
    }

    throw new Error('Cannot detect ontology namespace for ' + source);
}

function withRenderingMetadata(ttl, ontology) {
    const ontologyBlock = getOntologyBlock(ttl, ontology.namespace);
    const title = firstMatch(ontologyBlock, [
        /owl:title\s+"([^"]+)"/,
        /dct(?:erms?)?:title\s+"([^"]+)"/,
        /rdfs:label\s+"([^"]+)"/,
    ]) || titleFromName(ontology.name);
    const description = firstMatch(ontologyBlock, [
        /dct(?:erms?)?:abstract\s+"([^"]+)"/,
        /dct(?:erms?)?:description\s+"([^"]+)"/,
        /rdfs:comment\s+"([^"]+)"/,
    ]) || `${title} documentation.`;
    const triples = [];

    if (!/owl:title\s+/.test(ttl)) {
        triples.push(`<${ontology.namespace}> <http://www.w3.org/2002/07/owl#title> ${literal(title)} .`);
    }

    if (!/(?:dct|dcterms):abstract\s+/.test(ttl)) {
        triples.push(`<${ontology.namespace}> <http://purl.org/dc/terms/abstract> ${literal(description)} .`);
    }

    if (!/(?:dct|dcterms):description\s+/.test(ttl)) {
        triples.push(`<${ontology.namespace}> <http://purl.org/dc/terms/description> ${literal(description)} .`);
    }

    return triples.length ? `${ttl}\n\n${triples.join('\n')}\n` : ttl;
}

function getOntologyBlock(ttl, namespace) {
    const ontologyStart = new RegExp(`<${escapeRegExp(namespace)}>\\s+(?:rdf:type|a)\\s+owl:Ontology`).exec(ttl);
    const start = ontologyStart ? ontologyStart.index : -1;

    if (start === -1) {
        return '';
    }

    const end = ttl.indexOf('\n\n', start);

    return ttl.slice(start, end === -1 ? undefined : end);
}

function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function firstMatch(text, patterns) {
    for (const pattern of patterns) {
        const match = text.match(pattern);

        if (match) {
            return match[1];
        }
    }

    return null;
}

function titleFromName(name) {
    return name
        .split(/[-_]/)
        .map(part => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ') + ' Ontology';
}

function literal(value) {
    return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

// Which catalogued ontology a term belongs to: the one whose IRI is the longest
// prefix of the term's IRI. agora.ttl mentions api:WeatherAPI, but
// http://onto.vaimee.com/agora/api# is a longer match than
// http://onto.vaimee.com/agora#, so the term is counted for Weather APIs,
// not for Agorà. Terms of reused vocabularies (sosa:, dcat:) match no ontology
// and are not counted.
function ownerOf(iri) {
    let owner = null;
    let ownerLength = -1;

    ontologies.forEach(ontology => {
        const base = ontology.namespace.replace(/[#/]+$/, '');
        const boundary = iri.charAt(base.length);

        if (iri.startsWith(base) && (boundary === '#' || boundary === '/') && base.length > ownerLength) {
            owner = ontology;
            ownerLength = base.length;
        }
    });

    return owner;
}

// Namespace -> prefix, from the @prefix lines of every ontology, so search
// results can show "api:qos" instead of a full IRI. Named prefixes win over
// the empty ":" prefix, which is replaced by the folder name.
function collectPrefixes(ontologies) {
    const prefixes = new Map();
    const declaration = /@prefix\s+([\w-]*):\s*<([^>]+)>\s*\./g;

    ontologies.forEach(ontology => {
        const ttl = fs.readFileSync(ontology.source, 'UTF-8');
        for (const [, prefix, namespace] of ttl.matchAll(declaration)) {
            if (prefix) prefixes.set(namespace, prefix);
            else if (!prefixes.has(namespace)) prefixes.set(namespace, ontology.name);
        }
    });

    return prefixes;
}
