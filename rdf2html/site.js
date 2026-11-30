// Builds the onto.vaimee.com landing page and its term search index.
//
// render.js renders each ontology's documentation and, while that ontology is
// still loaded in uRDF, calls describe() to collect its terms. Once every
// ontology is done it calls buildSite(), which assembles public/:
//
//   public/
//     index.html          landing page: search box + one card per ontology
//     search-index.json   every term of every ontology, for the search box
//     css/ fonts/ js/ …   copied from site/
//     <ontology>/         copied from each ontology folder (.ttl + .html)
//
// Card content (title, IRI, version, abstract, counts) is read from the .ttl files.

const fs = require('fs');
const path = require('path');

const SITE_URL = (process.env.SITE_URL || 'https://onto.vaimee.com').replace(/\/$/, '');
const REPO_URL = 'https://github.com/vaimee/ontologies';
const WEBVOWL_URL = 'https://service.tib.eu/webvowl/';

const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
const OWL = 'http://www.w3.org/2002/07/owl#';
const SKOS = 'http://www.w3.org/2004/02/skos/core#';
const SH = 'http://www.w3.org/ns/shacl#';
const DCTERMS = 'http://purl.org/dc/terms/';
const DC = 'http://purl.org/dc/elements/1.1/';

// What kind of term a resource is, from its rdf:type. The first match wins,
// so a SKOS concept that is also an owl:NamedIndividual counts as a concept.
const KINDS = [
    { kind: 'Class', plural: 'classes', types: [OWL + 'Class', RDFS + 'Class'] },
    { kind: 'Property', plural: 'properties', types: [OWL + 'ObjectProperty', OWL + 'DatatypeProperty', OWL + 'AnnotationProperty', RDF + 'Property'] },
    { kind: 'Concept', plural: 'SKOS concepts', types: [SKOS + 'Concept', SKOS + 'ConceptScheme'] },
    { kind: 'Shape', plural: 'SHACL shapes', types: [SH + 'NodeShape', SH + 'PropertyShape'] },
];
const INDIVIDUAL = { kind: 'Individual', plural: 'individuals' };
const NOT_A_TERM = [OWL + 'Ontology'];

const LABEL_PROPERTIES = [RDFS + 'label', SKOS + 'prefLabel'];
const DEFINITION_PROPERTIES = [SKOS + 'definition', RDFS + 'comment', DCTERMS + 'description', DC + 'description'];
const DEFINITION_MAX = 220;

/**
 * Collects the terms an ontology defines. Call it while the ontology is
 * loaded in uRDF. `owns(iri)` says whether a term belongs to this ontology
 * rather than to a vocabulary it reuses (see ownerOf in render.js).
 */
function describe(urdf, ontology, owns) {
    return urdf.query('SELECT ?s ?p ?o WHERE { ?s ?p ?o }').then(rows => {
        const subjects = new Map();
        const labelProperties = new Set(LABEL_PROPERTIES);

        rows.forEach(({ s, p, o }) => {
            if (s.type !== 'uri') return;
            // Sub-properties of rdfs:label (e.g. api:label) count as labels.
            if (p.value === RDFS + 'subPropertyOf' && o.value === RDFS + 'label') {
                labelProperties.add(s.value);
            }
            if (!subjects.has(s.value)) {
                subjects.set(s.value, { types: [], props: [] });
            }
            const entry = subjects.get(s.value);
            if (p.value === RDF + 'type') entry.types.push(o.value);
            else entry.props.push({ p: p.value, o });
        });

        const ontologyEntry = subjects.get(ontology.namespace);
        const version = ontologyEntry && pickLiteral(ontologyEntry.props, [OWL + 'versionInfo']);

        const terms = [];
        subjects.forEach((entry, iri) => {
            if (!entry.types.length || entry.types.some(t => NOT_A_TERM.includes(t)) || !owns(iri)) return;

            const kind = KINDS.find(k => k.types.some(t => entry.types.includes(t))) || INDIVIDUAL;
            const name = localName(iri);

            terms.push({
                iri,
                name,
                kind: kind.kind,
                label: pickLiteral(entry.props, [...labelProperties]) || name,
                definition: shorten(pickLiteral(entry.props, DEFINITION_PROPERTIES) || '', DEFINITION_MAX),
            });
        });

        terms.sort((a, b) => a.label.localeCompare(b.label));
        return { version: version || '', terms };
    });
}

/** Writes public/: site assets, ontology folders, index.html and search-index.json. */
function buildSite({ repoRoot, siteRoot, ontologies, catalog, prefixes }) {
    fs.rmSync(siteRoot, { recursive: true, force: true });
    fs.mkdirSync(siteRoot, { recursive: true });

    copyDirectory(path.join(repoRoot, 'site'), siteRoot);
    ontologies.forEach(o => copyDirectory(path.dirname(o.source), path.join(siteRoot, o.name)));

    const groups = groupOntologies(ontologies, catalog);
    fs.writeFileSync(path.join(siteRoot, 'index.html'), renderIndex(groups));
    fs.writeFileSync(path.join(siteRoot, 'search-index.json'), JSON.stringify(searchIndex(ontologies, prefixes)));

    const termCount = ontologies.reduce((n, o) => n + (o.terms ? o.terms.length : 0), 0);
    console.log(`Landing page: ${ontologies.length} ontologies in ${groups.length} groups, ${termCount} terms indexed for search`);
}

function groupOntologies(ontologies, catalog) {
    const byName = new Map(ontologies.map(o => [o.name, o]));
    const placed = new Set();

    const groups = catalog.groups.map(group => {
        const members = group.ontologies
            .map(name => {
                if (!byName.has(name)) {
                    console.warn(`Warning: catalog.json lists "${name}" in group "${group.id}", but no such ontology folder was found`);
                    return null;
                }
                placed.add(name);
                return byName.get(name);
            })
            .filter(Boolean);
        return { ...group, members };
    }).filter(group => group.members.length);

    const others = ontologies.filter(o => !placed.has(o.name));
    if (others.length) {
        others.forEach(o => console.warn(`Warning: "${o.name}" is not in any group in catalog.json; listing it under "Other ontologies"`));
        groups.push({ id: 'other', title: 'Other ontologies', summary: '', members: others });
    }
    return groups;
}

function searchIndex(ontologies, prefixes) {
    return {
        ontologies: Object.fromEntries(ontologies.map(o => [o.name, o.title])),
        terms: ontologies.flatMap(o => (o.terms || []).map(t => ({
            ontology: o.name,
            kind: t.kind,
            label: t.label,
            curie: curie(t.iri, prefixes, o.name),
            definition: t.definition,
            href: `/${o.name}/${path.basename(o.html)}#${encodeURIComponent(t.name)}`,
        }))),
    };
}

// ── HTML ────────────────────────────────────────────────────────────────────

function renderIndex(groups) {
    const year = new Date().getFullYear();
    const sections = groups.map(renderGroup).join('\n');

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>VAIMEE Ontologies</title>
  <meta name="description" content="Ontologies maintained by VAIMEE for the Agorà platform, the HARMONI EU project and SEPA applications: documentation, Turtle downloads and term search.">
  <link rel="canonical" href="${SITE_URL}/">
  <link rel="icon" href="/ICON_VAIMEE.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/fonts/fonts.css">
  <link rel="stylesheet" href="/css/vaimee.css">
  <link rel="stylesheet" href="/css/site.css">
</head>
<body>

<nav class="main-nav" aria-label="Main">
  <div class="nav-inner">
    <a class="nav-logo" href="/">
      <img src="/ICON_VAIMEE_WHITE.svg" width="28" height="28" alt="">
      VAIMEE <span>Ontologies</span>
    </a>
    <ul class="nav-menu">
      <li><a href="#catalog">Catalogue</a></li>
      <li><a href="#developers">For developers</a></li>
    </ul>
    <div class="nav-actions">
      <a href="${REPO_URL}" target="_blank" rel="noopener">GitHub ↗</a>
      <a href="https://vaimee.com" target="_blank" rel="noopener">vaimee.com ↗</a>
    </div>
  </div>
</nav>

<header class="subpage-head">
  <div class="section-inner">
    <p class="section-label">VAIMEE · Semantic models</p>
    <h1>Ontologies</h1>
    <p>Vocabularies maintained by VAIMEE for its platforms and research projects. Each ontology has a permanent IRI that serves the documentation in a browser and the Turtle source to RDF tools.</p>

    <div class="search" role="search">
      <label class="visually-hidden" for="term-search">Search all terms</label>
      <div class="search-box">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <input id="term-search" type="search" autocomplete="off" spellcheck="false"
               placeholder="Search classes, properties and data sources…"
               role="combobox" aria-expanded="false" aria-controls="search-list" aria-autocomplete="list">
        <kbd aria-hidden="true">/</kbd>
      </div>
      <p class="search-hint">Try <button type="button" data-example="flood">flood</button>, <button type="button" data-example="weather forecast">weather forecast</button> or <button type="button" data-example="soil">soil</button>. Searches all terms of all ontologies.</p>
      <div class="search-results" id="search-results" hidden>
        <p class="search-status" id="search-status" role="status" aria-live="polite"></p>
        <ol id="search-list" role="listbox" aria-label="Matching terms"></ol>
      </div>
    </div>
  </div>
</header>

<main class="onto-body" id="catalog">
  <div class="section-inner">
${sections}
  </div>
</main>

<section class="dev" id="developers" aria-labelledby="dev-title">
  <div class="section-inner">
    <p class="section-label">For developers</p>
    <h2 id="dev-title">Use the ontologies in your own tools</h2>
    <p class="dev-lead">Each ontology IRI uses content negotiation: it returns the HTML documentation by default and the Turtle source when the request accepts <code>text/turtle</code>.</p>
    <div class="dev-grid">
      <div class="dev-item">
        <h3>Fetch an ontology</h3>
        <p>Request <code>text/turtle</code> from the ontology IRI.</p>
<pre><code>curl -H "Accept: text/turtle" \\
  ${SITE_URL}/agora</code></pre>
      </div>
      <div class="dev-item">
        <h3>Load it in Python</h3>
        <p>With <a href="https://rdflib.readthedocs.io" target="_blank" rel="noopener">rdflib</a> or any RDF library.</p>
<pre><code>from rdflib import Graph

g = Graph().parse(
    "${SITE_URL}/harmoni/harmoni.ttl")
print(len(g), "triples")</code></pre>
      </div>
      <div class="dev-item">
        <h3>Source and changes</h3>
        <p>Sources are on <a href="${REPO_URL}" target="_blank" rel="noopener">GitHub</a>. Report problems or request terms in an <a href="${REPO_URL}/issues" target="_blank" rel="noopener">issue</a>.</p>
      </div>
    </div>
  </div>
</section>

<footer>
  <div class="footer-inner">
    <div class="footer-top">
      <div>
        <div class="footer-logo">
          <img src="/ICON_VAIMEE_WHITE.svg" width="26" height="26" alt="">
          VAIMEE Ontologies
        </div>
        <p class="footer-tagline">Ontologies maintained by VAIMEE for its platforms and research projects.</p>
      </div>
      <nav class="footer-links" aria-label="Elsewhere">
        <a href="https://vaimee.com" target="_blank" rel="noopener">vaimee.com</a>
        <a href="${REPO_URL}" target="_blank" rel="noopener">GitHub repository</a>
        <a href="${REPO_URL}/issues" target="_blank" rel="noopener">Report an issue</a>
      </nav>
    </div>
    <div class="footer-bottom">
      <span class="footer-copy">© ${year} VAIMEE srl · Via Adelaide Ristori 11, 40127 Bologna, Italy · CF/P.IVA 03859291209 · REA BO-551672</span>
    </div>
  </div>
</footer>

<script src="/js/catalog.js" defer></script>
</body>
</html>
`;
}

function renderGroup(group) {
    const summary = group.summary ? `\n        <p>${escapeHtml(group.summary)}</p>` : '';
    return `    <section class="onto-group" id="${escapeHtml(group.id)}" aria-labelledby="group-${escapeHtml(group.id)}">
      <div class="onto-group-head">
        <h2 id="group-${escapeHtml(group.id)}">${escapeHtml(group.title)}</h2>${summary}
      </div>
      <div class="onto-grid">
${group.members.map(renderCard).join('\n')}
      </div>
    </section>`;
}

function renderCard(ontology) {
    const doc = `/${ontology.name}/${path.basename(ontology.html)}`;
    const ttl = `/${ontology.publicSource}`;
    const webvowl = `${WEBVOWL_URL}#iri=${SITE_URL}${ttl}`;
    const version = ontology.version ? ` <span class="onto-version">v${escapeHtml(ontology.version)}</span>` : '';
    const counts = countTerms(ontology.terms || [])
        .map(c => `          <li>${c}</li>`)
        .join('\n');

    return `        <article class="onto-card">
          <h3><a href="${doc}">${escapeHtml(ontology.title)}</a></h3>
          <p class="onto-iri"><code>${escapeHtml(ontology.namespace)}</code>${version}
            <button class="copy-btn" type="button" data-copy="${escapeHtml(ontology.namespace)}" aria-label="Copy the IRI of ${escapeHtml(ontology.title)}">Copy IRI</button></p>
          <p class="onto-desc">${escapeHtml(ontology.abstract)}</p>
          <ul class="onto-counts" aria-label="Size">
${counts}
          </ul>
          <p class="onto-links">
            <a href="${doc}">Documentation</a>
            <a href="${ttl}">Turtle</a>
            <a class="ext" href="${escapeHtml(webvowl)}" target="_blank" rel="noopener">WebVOWL graph</a>
          </p>
        </article>`;
}

function countTerms(terms) {
    return [...KINDS, INDIVIDUAL]
        .map(k => ({ k, n: terms.filter(t => t.kind === k.kind).length }))
        .filter(({ n }) => n > 0)
        .map(({ k, n }) => `${n} ${n === 1 ? k.kind.toLowerCase() : k.plural}`);
}

// ── Helpers ─────────────────────────────────────────────────────────────────

// Prefer an English literal, then one without a language tag, then any.
function pickLiteral(props, properties) {
    const candidates = props.filter(({ p, o }) => properties.includes(p) && o.type === 'literal').map(({ o }) => o);
    const best = candidates.find(o => o.lang === 'en') || candidates.find(o => !o.lang) || candidates[0];
    return best ? best.value.replace(/\s+/g, ' ').trim() : null;
}

function localName(iri) {
    return iri.replace(/^.*[#/]/, '');
}

// "http://onto.vaimee.com/agora/api#qos" -> "api:qos", using the prefixes the
// .ttl files declare. Falls back to the ontology folder name.
function curie(iri, prefixes, fallback) {
    let best = null;
    prefixes.forEach((prefix, ns) => {
        if (iri.startsWith(ns) && (!best || ns.length > best.ns.length)) best = { ns, prefix };
    });
    return best ? `${best.prefix}:${iri.slice(best.ns.length)}` : `${fallback}:${localName(iri)}`;
}

function shorten(text, max) {
    if (text.length <= max) return text;
    const cut = text.slice(0, max);
    return cut.slice(0, cut.lastIndexOf(' ')).replace(/[,;:.\s]+$/, '') + '…';
}

function escapeHtml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function copyDirectory(source, target) {
    fs.mkdirSync(target, { recursive: true });
    fs.readdirSync(source, { withFileTypes: true }).forEach(entry => {
        if (entry.name === '.DS_Store') return;
        const from = path.join(source, entry.name);
        const to = path.join(target, entry.name);
        if (entry.isDirectory()) copyDirectory(from, to);
        else fs.copyFileSync(from, to);
    });
}

module.exports = { describe, buildSite };
