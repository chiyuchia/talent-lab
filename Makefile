.PHONY: dev install build start test backend-test check-badchars check compose-up compose-down

install:
	npm ci

dev:
	npm run dev

build:
	npm run build

start:
	npm start

test backend-test:
	npm test

check-badchars:
	npm run check:badchars

check:
	npm run typecheck
	npm run lint
	npm test
	$(MAKE) check-badchars

compose-up:
	docker compose --env-file deploy/.env.release -f deploy/docker-compose.yml up -d --no-build

compose-down:
	docker compose --env-file deploy/.env.release -f deploy/docker-compose.yml down
