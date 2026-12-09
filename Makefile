.PHONY: db-up db-down db-migrate dev-backend dev-frontend test-backend test-frontend cleanup-backend build-backend build-frontend build

db-up:
	docker compose up -d postgres pgbouncer minio

db-migrate:
	docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U $${POSTGRES_USER:-spotway} -d $${POSTGRES_DB:-spotway} < backend/migrations/000003_allow_transport_end_day.up.sql

db-down:
	docker compose down

dev-backend:
	cd backend && go run ./cmd/server

dev-frontend:
	cd frontend && npm run dev

test-backend:
	cd backend && go test -race ./...

test-frontend:
	cd frontend && npm run test && npm run lint

cleanup-backend:
	cd backend && go run ./cmd/server -mode=cleanup

build-backend:
	cd backend && go build -o bin/spotway-server ./cmd/server

build-frontend:
	cd frontend && npm run build

build: build-backend build-frontend
