CODE ?= code
# vsce 4.x requires Node 22+.
VSCE ?= npx --yes @vscode/vsce@4.1.1
VERSION := $(shell node -p "require('./package.json').version")
VSIX := build/amforth-asm-help-$(VERSION).vsix

.DEFAULT_GOAL := help
.PHONY: help vsix install clean

help:
	@printf 'Targets:\n'
	@printf '  make vsix     Package the extension as $(VSIX)\n'
	@printf '  make install  Package and install it in VS Code\n'
	@printf '  make clean    Remove the generated VSIX\n'

vsix:
	mkdir -p build
	$(VSCE) package --out "$(VSIX)"

install: vsix
	$(CODE) --install-extension "$(VSIX)" --force

clean:
	rm -f "$(VSIX)"
