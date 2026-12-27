# MetaFarm

Production web platform and operational management system for MetaFarm (Palm Oil & Stingless Bee Farm), located in Pluak Daeng, Rayong, Thailand.

Built with **Astro 7**, **Tailwind CSS 4**, and **Cloudflare Workers (D1, R2)**.

[![Production Status](https://img.shields.io/badge/Production-Live-2ea44f)](https://metafarm.wong-saengsurasak.workers.dev)
[![Platform](https://img.shields.io/badge/Platform-Cloudflare%20Workers-f38020)](https://workers.cloudflare.com)
[![Framework](https://img.shields.io/badge/Framework-Astro%207-bc52ee)](https://astro.build)
[![Styling](https://img.shields.io/badge/Styling-Tailwind%20CSS%204-06b6d4)](https://tailwindcss.com)
[![Package Manager](https://img.shields.io/badge/Package%20Manager-Bun%201.3-fbf0df)](https://bun.sh)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D24%20LTS-339933)](https://nodejs.org)
[![CI](https://github.com/wongsakorn-s/metafarm/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/wongsakorn-s/metafarm/actions/workflows/ci.yml)

---

## Table of Contents

- [Overview](#overview)
- [System Architecture & Stack](#system-architecture--stack)
- [Core Features](#core-features)
- [Getting Started](#getting-started)
- [Development and QA Scripts](#development-and-qa-scripts)
- [Project Directory Structure](#project-directory-structure)
- [Documentation Index](#documentation-index)
- [Operational Safety & Compliance](#operational-safety--compliance)

---

## Overview

MetaFarm operates a 50-rai palm oil orchard and an apiary of silver-haired stingless bees (*Tetragonula pegdeni* / ชันโรงขนเงิน) housed in proprietary teak hives. 

The system delivers a dual-purpose platform:
1. **Public Web Portal:** Educational articles, scientific research summaries, product catalogs, and traceability verification via digital hive passports and honey extraction lot lookups.
2. **Operational Backoffice (`/admin`):** Field records (honey extractions, colony divisions, queen rearing), media management, inventory, multi-channel customer orders, role-based access control, and offline-capable data synchronization for orchard work.

---

## System Architecture & Stack

| Component | Technology | Rationale & Characteristics |
|---|---|---|
| **Framework & SSR** | Astro 7 + Tailwind CSS 4 | Zero React client runtime overhead. Client scripts use modular vanilla TypeScript. CI runs Lighthouse against selected public pages. |
| **Compute Engine** | Cloudflare Workers | Server-side rendering and static asset delivery at the edge. |
| **Database** | Cloudflare D1 + Drizzle ORM | SQLite at the edge with typed queries, strict foreign key constraints, versioned SQL migrations, and nightly automated backups. |
| **Object Storage** | Cloudflare R2 | S3-compatible asset storage for full-resolution photos, 800px and 480px derivatives, and H.264 video. Media uploads automatically undergo client and server EXIF/GPS scrubbing. |
| **Testing & Verification** | Vitest + Playwright Core | Vitest covers domain logic, middleware, D1 queries and Astro components. D1 tests use temporary databases. Playwright checks run separately in a browser. |

---

## Core Features

### Public Platform

- **Knowledge Base:**
  - Stingless Bee Biology (`/stingless-bee`): Anatomy, hive architecture, and colony behavior.
  - Honey Properties (`/honey`): Raw honey characteristics compliant with consumer food labeling guidelines.
  - Scientific Research (`/learn/research`): Peer-reviewed studies on stingless bee honey.
- **Product Catalog (`/products`):**
  - Live Colonies (`/products/hives/[code]`): Complete colony listings with top-down interior photos (through transparent hive covers) and queen origin history.
  - Equipment & Honey: Custom teak boxes (`/products/hive-box`) and bottled honey (`/products/stingless-honey`).
- **Hive Passport (`/passport/[code]`):**
  - Public records for individual colonies showing acquisition date, queen mother/egg origins, daughter colony lineages, timeline history, and 4:3 garden location photos.
- **Lot Traceability (`/lot/[code]`):**
  - Scannable bottle QR codes linking consumers directly to harvest dates, source hives, and batch origin records.
- **Interactive Media Experience:**
  - Dynamic on-page thumbnail switcher coupled with a touch-friendly, hardware-accelerated lightbox supporting pinch-to-zoom, double-tap, mouse wheel zoom, and pan.

### Operational Backoffice (`/admin`)

- **Hive Registry & Event Logging:**
  - Log honey harvests (ml/g), queen cell extraction, colony division, and health inspections with deduplication and idempotency keys.
- **Dual Photo Pipeline:**
  - Distinct photo roles for garden location photos (wide 4:3 shots to locate hives in the orchard) and sale photos (top-down view through transparent sheets showing colony population).
- **Sales & Lot Allocation:**
  - Manual order capture from chat channels (LINE, Facebook), stock deduction on payment, and automated FIFO honey lot allocation per bottle size.
- **Field & Offline Readiness:**
  - PWA support for mobile installation.
  - IndexedDB outbox queue ensuring offline form submissions in the orchard sync automatically when connectivity returns.
- **Role-Based Access Control (RBAC):**
  - Three distinct roles: Owner, Admin, and Staff (Staff cannot view revenue, supplier identities, or customer personal information).
- **Readiness Verification (`/admin/readiness`):**
  - Real-time launch checklist verifying real contact channels, confirmed pricing, required hive media, and pending field data.

---

## Getting Started

### Prerequisites

- **Node.js 24 or newer** for Astro and Node scripts, plus **Bun 1.3.11** for package management and script execution.

### Local Environment Setup

1. **Install dependencies:**
   ```sh
   bun install --frozen-lockfile
   ```

2. **Initialize local database and apply migrations:**
   ```sh
   bun run db:migrate:local
   ```

3. **Optional sample data for an empty local database**

   The CI fixture adds two fictional hives. It requires no private files.

   ```sh
   bunx wrangler d1 execute metafarm-db --local --file scripts/ci-seed.sql
   ```

   For an authorized Excel import, use a separate empty local database. The import reads `private/ข้อมูลเบื้องต้น.xlsx` by default. The seed step replaces existing data. See the [deployment runbook](docs/10-deploy-runbook.md) before working with a backup.

   <details>
   <summary>Import an authorized workbook into an empty local database</summary>

   ```sh
   bun run import:excel
   bun run db:seed:local
   bun run media:seed:local
   bun run products:seed:local
   ```

   </details>

4. **Create a local owner account:**
   ```sh
   bun run user:create -- --email owner@metafarm.local --generate
   ```
   *Generated credentials are saved to `private/dev-owner.txt`.*

5. **Start local development server:**
   ```sh
   bunx astro dev --background
   bunx astro dev status
   ```
   - Use `bunx astro dev logs` for diagnostics and `bunx astro dev stop` to stop it before running checks or builds.
   - Public Website: `http://localhost:4321`
   - Admin Backoffice: `http://localhost:4321/admin`

---

## Development and QA Scripts

### Code Quality and Unit Testing

Run these checks from the repository root. Both Vitest runs report their own totals. The [CI workflow](.github/workflows/ci.yml) runs them on pushes to `main` and on pull requests.

```sh
bun run check              # Run Astro and TypeScript static type checks
bun run test               # Vitest: server/lib tests + component tests (Astro Container)
bun run test:components    # component tests only (src/components/*.test.ts)
bun run build              # Produce production build assets
bun run preview            # Preview production build locally
```

### Comprehensive QA and Verification

Run browser checks against a local server. Form, offline, sorting and role checks can write test data. Use a disposable local database and test accounts. See the [developer guide](docs/README.md) for the setup and [release checklist](docs/10-deploy-runbook.md) for production operations.

```sh
# Verify rendering across desktop and mobile in installed Chromium/Edge
bun run check:browser

# Emulate mobile touchscreen UX (tap targets >= 44px, inputs >= 16px, offline resilience)
bun run check:mobile

# Scan public endpoints to ensure no confidential data (purchase price, supplier, customer PII) leaks
bun run check:leaks

# Exercise admin forms and uploads against localhost
bun run check:forms
bun run check:sort         # Gallery photo ordering

# Verify staff permission boundaries (confidential financial and customer isolation)
bun run check:staff

# Test offline outbox queue and network recovery behavior
bun run check:offline

# Audit mobile Lighthouse performance and accessibility scores
bun run check:lighthouse

# Lint (ESLint) and formatting (Prettier)
bun run lint
bun run format:check   # bun run format to fix

# axe-core (WCAG 2.2 AA) on public + admin pages (admin needs private/dev-owner.txt or ADMIN_EMAIL/ADMIN_PASSWORD; admin-role view needs ADMIN_ROLE_EMAIL/ADMIN_ROLE_PASSWORD; staff view needs private/dev-staff.txt or STAFF_EMAIL/STAFF_PASSWORD), mobile + desktop; needs a build served on :4500
# (bun run build && bunx astro preview --port 4500). Runs in CI as the `a11y` job.
BASE_URL=http://localhost:4500 bun run check:a11y
```

### Data and Operations

```sh
bun run brand:build        # Generate optimized web logos and favicons from source assets
bun run predeploy          # Check local D1, content and config. Exit 1 when blocked
bun run snapshot:export    # Export sensitive local data and media into private/export/
bun run media:medium       # Create 800px derivatives for older photos (dry-run; add -- --yes to write, -- --remote for production)
bun run generate-types     # Update Cloudflare Worker typing definitions
```

---

## Project Directory Structure

```
metafarm/
├── content/               # Editable Markdown articles (loaded via src/lib/content.ts)
│   ├── learn/             # Scientific research summaries
│   ├── pages/             # Informational pages (species, honey, privacy)
│   └── training/          # Training course descriptions
├── design/                # Brand logo source files (brand:build → public/brand)
├── design-system/         # Design system tokens and UX standards (MASTER.md)
├── docs/                  # Architectural documentation, decisions, and runbooks
├── drizzle/               # D1 SQL migration files
├── private/               # Local-only supplier raw data and Excel imports (gitignored)
├── scripts/               # Automation scripts (import, backup, testing, and deployment)
└── src/                   # Application source code
    ├── components/        # Reusable Astro UI components
    ├── db/                # Drizzle schema definitions (schema.ts)
    ├── layouts/           # Page layouts (PublicLayout.astro, AdminLayout.astro)
    ├── lib/               # Shared domain utilities, validation, and SEO helpers
    ├── pages/             # File-based routing (public routes and /admin/* endpoints)
    ├── scripts/           # Client-side scripts (lightbox, outbox, image resize)
    ├── server/            # Server-side business logic, DB queries, and auth
    └── styles/            # Global Tailwind CSS 4 style definitions
```

---

## Documentation Index

Detailed engineering plans and operational guidelines are maintained in the [`docs/`](docs/) directory:

| Document | Description |
|---|---|
| [**docs/README.md**](docs/README.md) | Developer quick start and guide to current and historical documents. |
| [**docs/00-roadmap.md**](docs/00-roadmap.md) | Historical roadmap and milestones for phases 0–5. |
| [**docs/01-requirements.md**](docs/01-requirements.md) | Stakeholder requirements, non-functional constraints, and user stories. |
| [**docs/02-architecture.md**](docs/02-architecture.md) | System architecture, edge execution model, and security isolation. |
| [**docs/03-data-model.md**](docs/03-data-model.md) | Entity relationship diagrams, schema specifications, and confidential field markers. |
| [**docs/04-sitemap.md**](docs/04-sitemap.md) | Complete URL mapping and desktop/mobile interface layouts. |
| [**docs/05-sales-channels.md**](docs/05-sales-channels.md) | Commercial workflows, customer communication, and regulatory requirements. |
| [**docs/06-mock-data.md**](docs/06-mock-data.md) | Baseline farm metrics and sample pricing configurations. |
| [**docs/07-decisions.md**](docs/07-decisions.md) | Architecture Decision Records (ADRs) and technical rationales. |
| [**docs/08-stack-comparison.md**](docs/08-stack-comparison.md) | Architectural evaluation comparing edge runtimes, databases, and frameworks. |
| [**docs/09-research-notes.md**](docs/09-research-notes.md) | Academic references and source data for stingless bee honey claims. |
| [**docs/10-deploy-runbook.md**](docs/10-deploy-runbook.md) | Production release runbook, backup procedures, and disaster recovery. |
| [**docs/11-phase4-plan.md**](docs/11-phase4-plan.md) | Specifications for inventory, bottling, orders, and sales reporting. |
| [**docs/12-phase5-plan.md**](docs/12-phase5-plan.md) | Multi-user roles, concurrency safeguards, and offline orchard operations. |
| [**docs/13-admin-ux-plan.md**](docs/13-admin-ux-plan.md) | Admin navigation and mobile field workflows. |
| [**docs/14-public-ux-plan.md**](docs/14-public-ux-plan.md) | Public navigation and content layout. |

---

## Operational Safety & Compliance

> [!CAUTION]
> **Production Data Protection:**
> 1. Production is the single source of truth. Never run `seed.sql` or `snapshot.sql` against the remote production database; both scripts execute table-level deletions.
> 2. Supplier personal information and purchase agreements in `private/` are strictly confidential and must never be committed to git or exposed on public pages.
> 3. Fields flagged as confidential (purchase price, supplier name, customer personal information, private staff notes) must always pass through server-side allowlists before rendering.
> 4. In compliance with food advertising regulations, honey content must never claim curative, therapeutic, or medicinal properties. Product documentation must always reinforce: *"Stingless bee honey is a natural food, not a medical drug."*
