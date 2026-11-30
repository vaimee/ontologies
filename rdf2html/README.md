# rdf2html

Generates the documentation pages and the onto.vaimee.com landing page from the Turtle sources.

```sh
npm install        # once
npm run version    # CI only: rewrites owl:versionIRI / owl:versionInfo (update-versions.js)
npm run build      # render.js
```

- `render.js` discovers every top-level folder containing a `.ttl` that declares an `owl:Ontology`, renders `<name>.html` next to it with the [SPARQL Template](https://ns.inria.fr/sparql-template/) in `vaimee.rq`, then calls `site.js`.
- `site.js` builds `public/`: copies `site/` and the ontology folders, writes `index.html` from `catalog.json` and `search-index.json` from the terms of every ontology.
- `catalog.json` defines the groups of the landing page. Everything else shown on a card is read from the `.ttl` file.
