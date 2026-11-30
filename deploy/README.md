# Deployment

onto.vaimee.com runs the Docker image built by `.github/workflows/publish.yml` behind Traefik, managed by Portainer (see [portainer-traefik.md](portainer-traefik.md) and [portainer-stack.yml](portainer-stack.yml)).

## CI/CD

On every push to `main` (or manually from the Actions tab) the workflow:

1. sets `ONTOLOGY_VERSION=1.0.<run number>` and rewrites `owl:versionIRI` / `owl:versionInfo` in the automatically versioned ontologies (`rdf2html/update-versions.js`);
2. regenerates the HTML and commits the version bump with `[skip ci]`;
3. builds the image and pushes it to Docker Hub, tagged `latest`, `<branch>` and `sha-<commit>`;
4. calls the Portainer webhook, if configured, to redeploy.

Repository settings:

| Kind | Name | Value |
|---|---|---|
| Secret | `DOCKERHUB_USERNAME` | Docker Hub username |
| Secret | `DOCKERHUB_TOKEN` | Docker Hub access token (not the account password) |
| Secret | `PORTAINER_WEBHOOK_URL` | optional; stack redeploy webhook |
| Variable | `DOCKERHUB_REPOSITORY` | image name, e.g. `vaimee/ontologies` |

## Manual publish

```sh
docker login -u <dockerhub-username>
docker build -t vaimee/ontologies:latest .
docker push vaimee/ontologies:latest
```

The server is `linux/amd64`. From Apple Silicon, build a multi-architecture image with Buildx (`--push` is required; a multi-platform manifest cannot be `--load`ed):

```sh
docker buildx create --name ontologies-builder --use
docker buildx build --platform linux/amd64,linux/arm64 -t vaimee/ontologies:latest --push .
```

To test an AMD64 image locally on Apple Silicon:

```sh
docker buildx build --platform linux/amd64 -t ontologies:amd64 --load .
```

## Run the published image

```sh
docker pull vaimee/ontologies:latest
docker run -d --name ontologies --restart unless-stopped -p 80:80 vaimee/ontologies:latest
```

The container serves HTTP on port 80; TLS is terminated by Traefik. `nginx.conf` redirects to HTTPS when `X-Forwarded-Proto: http` is present.
