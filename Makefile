# The commands this project is worked with. Run `make` for the list.
.DEFAULT_GOAL := help
SHELL := /usr/bin/env bash
VERSION := $(shell cat VERSION)

.PHONY: help check test check-mutations check-ui check-image docs-check docs-generate brand-assets build deploy eval install release clean

help: ## this list
	@printf 'Atum %s\n\n' "$(VERSION)"
	@grep -E '^[a-z-]+:.*?##' $(MAKEFILE_LIST) | sed 's/:.*##/\t/' | awk -F'\t' '{printf "  \033[1m%-12s\033[0m %s\n", $$1, $$2}'

check: ## static gate: syntax, unit tests, build, manifests (no cluster)
	./scripts/check.sh

test: check ## the same, named the way people look for it

check-mutations: ## prove the tests fail when the code is deliberately broken
	./scripts/mutation-check.sh

check-ui: ## walk every view in a browser (needs playwright and CONSOLE_PASSWORD)
	node scripts/ui-audit.mjs

docs-check: ## documentation gate: structure, links, generated reference, diagrams, brand assets
	node scripts/docs/check.mjs && node scripts/docs/diagrams.mjs check && node scripts/docs/brand-assets.mjs check

docs-generate: ## rewrite the pages that are generated from the source
	node scripts/docs/generate.mjs

brand-assets: ## regenerate brand derivatives from docs/assets/brand/source (needs chromium for social preview)
	node scripts/docs/brand-assets.mjs

check-image: ## build and smoke the optional instance image (needs docker)
	./scripts/check-image.sh

build: ## build the console UI
	cd console && npm ci --no-fund --no-audit && npm run build

deploy: ## apply to the cluster this kubeconfig points at
	./scripts/deploy.sh

eval: ## the cluster suite (creates and destroys its own instances)
	./scripts/eval.sh

install: ## the guided installer (detects the backend, checks, applies, verifies)
	./install.sh

release: check ## tag the current VERSION and publish a GitHub release
	@test -z "$$(git status --porcelain)" || { echo "the tree is dirty - commit first" >&2; exit 1; }
	@git rev-parse "v$(VERSION)" >/dev/null 2>&1 && { echo "v$(VERSION) already exists" >&2; exit 1; } || true
	git tag -a "v$(VERSION)" -m "v$(VERSION)"
	git push origin "v$(VERSION)"
	@echo "pushed v$(VERSION) - the release workflow builds and publishes it"

clean: ## remove build artefacts
	rm -rf console/dist/index.html.tmp .payload.*
