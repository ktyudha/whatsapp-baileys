-include .postman/.env

.DEFAULT_GOAL := help
.PHONY: help \
	install dev start typecheck \
	build up down restart logs sh clean \
	postman-login postman-lint postman-diff postman-push postman-check-clean postman-pull

# Group headers use `##@ Name`, targets use `## description`.
##@ General

help: ## Show this help
	@awk 'BEGIN {FS = ":.*?## "} \
		/^##@/ { printf "\n\033[1m%s\033[0m\n", substr($$0, 5); next } \
		/^[a-zA-Z_-]+:.*?## / { printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2 }' $(MAKEFILE_LIST)
	@echo

##@ Development

install: ## Install dependencies
	bun install

dev: ## Run locally with hot reload
	bun run dev

start: ## Run locally without hot reload
	bun run start

typecheck: ## Type-check the project
	bun run typecheck

##@ Docker

build: ## Build/rebuild the docker image
	docker compose build

up: ## Start the app in docker (detached)
	docker compose up -d --build

down: ## Stop and remove the docker containers
	docker compose down

restart: down up ## Restart the docker containers

logs: ## Follow docker container logs
	docker compose logs -f app

sh: ## Open a shell inside the running container
	docker compose exec app sh

clean: ## Remove containers, volumes and dangling images created by this project
	docker compose down -v --rmi local

##@ Postman
# Collection lives in postman/ (v3 format), bound to the WABAILEYS workspace
# via .postman/resources.yaml. API key goes in .postman/.env (POSTMAN_API_KEY).

postman-login:
	@if [ -z "$(POSTMAN_API_KEY)" ]; then echo "Fill POSTMAN_API_KEY in .postman/.env first."; exit 1; fi
	@postman login --with-api-key "$(POSTMAN_API_KEY)" > /dev/null
	@postman whoami

postman-lint: postman-login ## Lint the local collection (same check as push)
	@postman workspace lint

postman-diff: postman-login ## Preview local vs workspace differences (read-only)
	@postman workspace diff

postman-push: postman-login ## Push postman/ to the Postman workspace
	@postman workspace push --yes

# Pull overwrites local files, so it is refused while postman/ has uncommitted changes.
postman-check-clean:
	@if [ -n "$$(git status --porcelain -- postman)" ]; then \
		echo "postman/ has uncommitted changes. Commit or stash first."; \
		git status --short -- postman; \
		exit 1; \
	fi

postman-pull: postman-check-clean postman-login ## Pull from the Postman workspace (asks for confirmation)
	@postman workspace diff
	@postman workspace pull
