# VAIMEE Ontologies

Ontologies maintained by [VAIMEE](https://vaimee.com) for its platforms and research projects, published at **[onto.vaimee.com](https://onto.vaimee.com)**.

| Ontology | IRI | Source |
|---|---|---|
| Agorà | `http://onto.vaimee.com/agora#` | [agora/agora.ttl](agora/agora.ttl) |
| Agorà Weather APIs | `http://onto.vaimee.com/agora/api#` | [weatherapi/weatherapi.ttl](weatherapi/weatherapi.ttl) |
| HARMONI Data Source Ontology | `http://harmoni-project.eu/ontology#` | [harmoni/harmoni.ttl](harmoni/harmoni.ttl) |
| Finite State Machine | `http://onto.vaimee.com/fsm#` | [fsm/fsm.ttl](fsm/fsm.ttl) |
| PAC | `https://onto.vaimee.com/pac#` | [pac/pac.ttl](pac/pac.ttl) |

Each ontology page on the site shows its documentation, version, term counts, a Turtle download and a WebVOWL graph. The site also offers a term search across all ontologies.

## Using an ontology

An ontology IRI returns HTML documentation in a browser and the Turtle source to RDF tools (content negotiation):

```sh
curl -H "Accept: text/turtle" https://onto.vaimee.com/agora
```

```python
from rdflib import Graph
g = Graph().parse("https://onto.vaimee.com/harmoni/harmoni.ttl")
```

## Versioning

`owl:versionIRI` and `owl:versionInfo` identify each release.

- **Agorà, FSM, PAC**: versioned automatically. Every push to `main` sets `1.0.<build number>` and commits it back.
- **Weather APIs, HARMONI**: versioned manually in the `.ttl` file.

Term IRIs are stable; a term is never renamed or deleted without a new version.

## Contributing

Open an [issue](https://github.com/vaimee/ontologies/issues) to report a problem or request a term, or a pull request against `main` from a feature branch. Changes to term IRIs or semantics require review by the ontology's `dcterms:creator`.

## Repository layout

```
<ontology>/      one folder per ontology: <name>.ttl and its generated <name>.html
site/            static assets of onto.vaimee.com (CSS, fonts, icons, search script)
rdf2html/        documentation generator (Node.js) and the landing page catalogue
nginx.conf       routing and content negotiation for the ontology IRIs
deploy/          CI/CD, Docker Hub and Portainer deployment
w3id/            notes on permanent identifiers
```

## Development

Requires Node.js 20 and Docker.

```sh
npm install --prefix rdf2html          # once
npm run --prefix rdf2html build        # .ttl → <ontology>/*.html + public/
python3 -m http.server 8080 --directory public
```

`public/` is generated and not committed. Before pushing, test with the production server, which applies `nginx.conf`:

```sh
docker build -t ontologies .
docker run --rm -p 8080:80 ontologies
curl -sI -H "Accept: text/turtle" http://localhost:8080/agora | grep -i content-type   # text/turtle
```

Adding an ontology: create `<name>/<name>.ttl` declaring an `owl:Ontology` with `dcterms:title` and `dcterms:abstract`, add a `map` and `location` block to `nginx.conf`, and list the folder in `rdf2html/catalog.json`. For automatic versioning, add it to `rdf2html/update-versions.js` and to the `git add` step in `.github/workflows/publish.yml`.

Deployment is documented in [deploy/README.md](deploy/README.md).

## Licence

[Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/). See [LICENSE](LICENSE).
