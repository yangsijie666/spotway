.PHONY: db-up db-down dev-backend dev-frontend test-backend build-backend build-frontend build

db-up:
	docker compose up -d postgres

db-down:
	docker compose down

dev-backend:
	cd backend && go run ./cmd/server

dev-frontend:
	cd frontend && npm run dev

test-backend:
	cd backend && go test -v ./...

build-backend:
	cd backend && go build -o bin/spotway-server ./cmd/server

build-frontend:
	cd frontend && npm run build

build: build-backend build-frontend
