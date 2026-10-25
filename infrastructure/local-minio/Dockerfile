# Same upstream version/data format as the former Docker Hub image. Local only.
# Source is verified by Go's checksum database; never use @latest or GOSUMDB=off.
FROM golang:1.24.2-alpine AS build
ENV CGO_ENABLED=0 GOPROXY=https://proxy.golang.org GOSUMDB=sum.golang.org GOTOOLCHAIN=local
# Preserve verified downloads/compilation across a failed network attempt. These
# are BuildKit caches, not host mounts or runtime storage volumes.
RUN --mount=type=cache,id=ustadesk-minio-modules,target=/go/pkg/mod,sharing=locked \
    --mount=type=cache,id=ustadesk-minio-compile,target=/root/.cache/go-build,sharing=locked \
    GOMAXPROCS=2 go install -p 2 -trimpath \
    -ldflags="-s -w -X github.com/minio/minio/cmd.Version=2025-04-22T22:12:26Z -X github.com/minio/minio/cmd.ReleaseTag=RELEASE.2025-04-22T22-12-26Z -X github.com/minio/minio/cmd.CommitID=0d7408fc9969caf07de6a8c3a84f9fbb10a6739e -X github.com/minio/minio/cmd.ShortCommitID=0d7408fc9969" \
    github.com/minio/minio@v0.0.0-20250422221226-0d7408fc9969 \
    && cp /go/pkg/mod/github.com/minio/minio@v0.0.0-20250422221226-0d7408fc9969/LICENSE /go/bin/minio-LICENSE

FROM alpine:3.21.3
RUN apk add --no-cache ca-certificates
COPY --from=build /go/bin/minio /usr/bin/minio
COPY --from=build /go/bin/minio-LICENSE /usr/share/licenses/minio/LICENSE
EXPOSE 9000 9001
ENTRYPOINT ["/usr/bin/minio"]
