---
title: "5. Platform approver ownership of build infrastructure"
status: Accepted
topics:
  - governance
  - ownership
---

# 5. Platform approver ownership of build infrastructure

Date: 2026-12-23

## Status

Accepted

## Context

Ownership in this repository has always been split along one line: the team that owns a
domain owns the code that implements it, and the platform group owns the substrate every
domain is built on. Feature teams are the subject-matter experts for their areas and decide
how those areas behave. Build infrastructure — container definitions, build scripts, and the
shared lint, TypeScript and test configs that every package inherits — has never been a
domain concern. It is the common ground underneath all of them.

That division worked without being written down while the repository was small. It no longer
does. There are now 28 packages and distributions, each with its own `OWNERS` file carrying
`options.no_parent_owners: true`. Prow enforces ownership per directory, with no notion of
"this file is domain code and that one is shared substrate," so the mechanical rule became
stricter than the model it was meant to express: the owning team approves everything in the
package, build infrastructure included.

The cost shows up on exactly the work that spans the repository. A CVE base-image bump, a Go
toolchain update, an ESLint flat-config migration or a bundler migration touches the same few
filenames in most packages, and each one needs a separate approval from a team with no
particular context on the change and no reason to prioritise it. The wider the improvement,
the slower it moves — the opposite of what the ownership model intended.

PR [#10838](https://github.com/opendatahub-io/odh-dashboard/pull/10838) narrowed the first
slice of this by creating `dependency-approvers` for dependency manifests, and deliberately
left `Dockerfile*` and tooling configs alone. This ADR records the underlying model and
narrows the remaining slice, so the rule in the `OWNERS` files matches the division of
ownership that has been in effect all along.

Setting how ownership is divided across the dashboard is the UI Architect's call; this record
exists so the reasoning and the limits are legible to everyone working in the repository, not
because the division itself is new.

## Options

**Leave the `OWNERS` files as they are.** Rejected. It keeps the mechanical rule stricter than
the ownership model and scales the wrong way — the broader the infrastructure improvement, the
more teams must be chased for approvals they have no context on.

**Give `platform-approvers` primary ownership of packages.** Rejected, and contrary to the
model. Platform are not the SMEs for feature areas and are not in the loop on product
decisions for them. The gap to close is narrow, and widening platform's reach into domain code
would break the half of the split that is working.

**Handle it case by case with `/override` or `general-approvers`.** Rejected. It leaves the
model unwritten, concentrates the work on a few people, and makes the rule invisible to the
next person who hits it — the problem this ADR exists to fix.

**Express the existing split as an explicit, anchored filter.** Chosen — see below.

## Decision

Encode the ownership split in the `OWNERS` files: feature teams own domain code, and
`platform-approvers` may approve build infrastructure in every package and distribution. The
filter is constrained in four ways so it expresses that split and nothing wider.

**Enumerated filenames, not a directory grant.** The filter lists exact names: container
definitions (`Dockerfile*`, `.dockerignore`), build scripts (`Makefile`), and shared tooling
configs (ESLint in its `.js`, `.cjs` and `.mjs` forms, `tsconfig.json`, Jest, `.gitignore`).
A file is covered because of what it is, not where it sits.

**Anchored to at most one directory level.** The pattern matches at the package root or one
level under `bff/`, `contract-tests/`, `cypress/`, `frontend/`, `services/` or `ui/`. Anything
deeper — a `tsconfig.json` inside `frontend/src/`, a `.gitignore` inside a Go package — falls
through to the owning team. This is what keeps the grant on shared substrate and out of source
trees, and it is why `upstream/` subtrees are untouched.

**Additive, never subtractive.** Prow filters accumulate. Every team keeps every approval right
it had; this adds a second eligible approver for a fixed file set. No team's ownership is
reduced, and no SME boundary moves.

**One identical pattern everywhere.** All participating `OWNERS` files carry a byte-identical
filter, so there is a single pattern to reason about and to extend. Packages whose `'.*'`
catch-all already lists `platform-approvers` omit it, because repeating it there is a no-op.

`platform-approvers` is also listed alongside `dependency-approvers` on the existing dependency
manifest filter, so an infrastructure change bundled with a version bump does not need the
package team purely for the manifest half.

Out of scope: feature code and extensions; `upstream/` subtrees; root-level files, which remain
with the root `OWNERS` approvers; and `packages/cypress`, which uses the top-level `approvers:`
form that causes Prow to ignore `filters:` entirely.

The authoritative file patterns live in the `OWNERS` files themselves; the ownership model is
documented in
[docs/adding-owners-and-reviewers.md](../adding-owners-and-reviewers.md#platform-approvers).

## Consequences

Repository-wide infrastructure work becomes tractable. A CVE base-image bump, a toolchain
update or a shared-config migration can land with one platform approval instead of one per
affected package, reviewed by the people who own that infrastructure.

The grant covers files that can change build behaviour — a `Dockerfile` or `Makefile` edit
affects produced artifacts, and a lint or TypeScript config edit affects what CI accepts. The
protection is not that these files are inert but that the grant is narrow, additive, held by a
named and reviewable alias, and recorded in git history like any other approval. A team that
wants its own eyes on its build files can still ask for that by convention.

Adding a new tooling variant means updating the pattern in every participating `OWNERS` file
rather than one place, since Prow has no shared-filter mechanism. The mitigation is that the
pattern is identical everywhere and the canonical copy lives in the documented template, so the
change is mechanical and verifiable by comparing the files.

Membership of `platform-approvers` now carries broader reach than before. Additions to that
alias should be reviewed with that in mind.

`packages/cypress` is left uncovered. Bringing it in requires restructuring its `OWNERS` into
the `filters:` form, which changes how another team's file is organised and is better handled
as its own change with that team's input.
