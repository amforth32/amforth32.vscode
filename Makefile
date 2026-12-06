CODE ?= code
VSCE ?= npx --yes @vscode/vsce
VERSION := $(shell node -p "require('./package.json').version")
VSIX := build/amforth-asm-help-$(VERSION).vsix

.DEFAULT_GOAL := help
.PHONY: help vsix install clean

help:
	@printf '%s\n' 'Targets:' '  make vsix     Package the extension as $(VSIX)' '  make install  Package and install it in VS Code' '  make clean    Remove the generated VSIX'

vsix:
	$(VSCE) package --out "$(VSIX)"

install: vsix
	$(CODE) --install-extension "$(VSIX)" --force

clean:
	rm -f "$(VSIX)"
