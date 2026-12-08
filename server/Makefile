.PHONY: deps run test build check migrate create-user

deps:
	go mod tidy
run:
	go run ./cmd/server
test:
	go test ./...
build:
	go build -o bin/server ./cmd/server
check:
	go run ./cmd/server -check
migrate:
	go run ./cmd/server -migrate
create-user:
	go run ./cmd/server -create-user

.PHONY: assets-plan assets-upload assets-list
assets-plan:
	./scripts/minio.sh
assets-upload:
	./scripts/minio.sh -action upload -execute
assets-list:
	./scripts/minio.sh -action list -prefix collections/
