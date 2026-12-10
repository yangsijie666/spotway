# syntax=docker/dockerfile:1

FROM golang:1.26-alpine AS builder

WORKDIR /src
ENV CGO_ENABLED=0 \
    GOTOOLCHAIN=auto

COPY go.mod go.sum ./
RUN go mod download

COPY . .

RUN go build -trimpath -ldflags="-s -w" -o /out/spotway-server ./cmd/server && \
    go build -trimpath -ldflags="-s -w" -o /out/spotway-invite ./cmd/invite

FROM alpine:3.21

RUN apk add --no-cache ca-certificates tzdata && \
    adduser -D -u 10001 spotway

WORKDIR /app
COPY --from=builder /out/spotway-server /app/spotway-server
COPY --from=builder /out/spotway-invite /app/spotway-invite

USER spotway
EXPOSE 8080

ENTRYPOINT ["/app/spotway-server"]
