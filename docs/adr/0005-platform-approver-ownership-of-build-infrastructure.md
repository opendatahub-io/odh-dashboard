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

Every package and distribution in the monorepo carries its own `OWNERS` file with
`options.no_parent_owners: true`, so the owning team approves every file inside it.
That boundary is correct for feature code: the owning team holds the domain knowledge
and should decide how their area behaves.

It is a poor fit for build infrastructure. A package's `Dockerfile`, `Makefile`,
ESLint config, `tsconfig.json`, Jest config and `.gitignore` are not domain artifacts —
they are local instances of repository-wide conventions, and they are usually changed
by repository-wide work: a CVE base-image bump, a Go toolchain update, an ESLint flat-config
migration, a bundler migration. Under per-package ownership each of those changes needs one
approval per package, from teams that have no particular context on the change and no reason
to prioritise reviewing it. The work stalls, and the stall is proportional to how many
packages the change touches, so the most repository-wide improvements are the slowest.

PR [#10838](https://github.com/opendatahub-io/odh-dashboard/pull/10838) established the shape
of a remedy for one narrow case by creating `dependency-approvers`, which may approve
dependency manifests in every package. It deliberately excluded `Dockerfile*`, leaving build
infrastructure unaddressed.

This ADR records the governance decision for that remaining surface, so the grant rests on a
recorded decision rather than on precedent alone.

## Options

**Leave ownership unchanged.** Rejected. It is the status quo that motivates this ADR, and it
scales the wrong way — the broader the infrastructure improvement, the more teams must be
chased.

**Give `platform-approvers` primary ownership of packages.** Rejected. It inverts the SME
model: platform would be able to approve feature code in areas where they are not the domain
experts and are not in the loop on product decisions. The problem to solve is narrow, and the
remedy should be too.

**Handle it case by case with `/override` or `general-approvers`.** Rejected. It produces no
durable record of who may approve what, concentrates the work on a small group, and makes the
rule invisible to the next person who hits it.

**Grant a narrow, anchored, additive filter.** Chosen — see below.

## Decision

`platform-approvers` may approve build infrastructure files in every package and distribution
`OWNERS` file, through a filter that is deliberately constrained in four ways.

**Enumerated filenames, not a directory grant.** The filter lists exact names: container
definitions (`Dockerfile*`, `.dockerignore`), build scripts (`Makefile`), and shared tooling
configs (ESLint in its `.js`, `.cjs` and `.mjs` forms, `tsconfig.json`, Jest, `.gitignore`).
A file is covered because of what it is, not where it sits.

**Anchored to at most one directory level.** The pattern matches at the package root or one
level under `bff/`, `contract-tests/`, `cypress/`, `frontend/`, `services/` or `ui/`. Anything
deeper — a `tsconfig.json` inside `frontend/src/`, a `.gitignore` inside a Go package — falls
through to the owning team. This is what keeps the grant out of source trees, and it is why
`upstream/` subtrees are untouched.

**Additive, never subtractive.** Prow filters accumulate. Every team keeps every approval right
it had; this adds a second eligible approver for a fixed file set. No team's ownership is
reduced by this decision.

**One identical pattern everywhere.** All participating `OWNERS` files carry a byte-identical
filter so there is a single pattern to reason about and to extend. Packages whose `'.*'`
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
affected package, and the teams who own that infrastructure are the ones reviewing it.

The grant covers files that can change build behaviour — a `Dockerfile` or `Makefile` edit
affects produced artifacts, and a lint or TypeScript config edit affects what CI accepts. The
protection is not that these files are inert but that the grant is narrow, additive, held by a
named and reviewable alias, and recorded in git history like any other approval. Teams that
want tighter control over their own build files can still require their own review by convention.

Adding a new tooling variant means updating the pattern in every participating `OWNERS` file
rather than one place, since Prow has no shared-filter mechanism. The mitigation is that the
pattern is identical everywhere and the canonical copy lives in the documented template, so the
change is mechanical and verifiable by comparing the files.

Membership of `platform-approvers` now carries broader reach than before. Additions to that
alias should be reviewed with that in mind.

`packages/cypress` is left uncovered by this decision. Bringing it in requires restructuring its
`OWNERS` into the `filters:` form, which changes how another team's file is organised and is
better handled as its own change with that team's input.
