# Developer Guide

This guide describes the repository as it currently exists. It is an educational land-registry demo, not a production land-title system. Read the [Deployment Guide](./Deployment%20Guide.md) for local and VM setup.

## 1. System at a glance

```text
Browser
  |
  | HTTP forms, session cookie, rendered HTML
  v
Node.js / Express (application-javascript/app.js)
  |
  +-- routes.js: sessions, role checks, validation, workflow orchestration
  |
  +-- MySQL database "test"
  |     users, land metadata, workflow queues, signatures and audit events
  |
  +-- Private application storage
  |     land photos and deed PDFs (not served from public/)
  |
  +-- Fabric CA (Org1)
  |     enrolls application identities and adds role attributes
  |
  +-- Fabric wallet (application-javascript/wallet)
  |     stores application X.509 identities on disk
  |
  +-- Fabric Gateway --> channel "mychannel" --> chaincode "basic"
        land assets, current ownership, transaction history
```

The browser-facing application uses server-rendered EJS templates. MySQL stores user accounts, location metadata and workflow queues. Hyperledger Fabric is the source of ledger transactions and asset history. The application joins the two stores by `land_id`, user CNIC and wallet username; Fabric and MySQL do not share a transaction or commit atomically.

The current Fabric configuration connects to the local Org1 peer and CA using the generated Org1 connection profile. The test network has Org1 and Org2 peers, one Raft orderer, Fabric CAs and CouchDB state databases.

## 2. Repository map

### Project root

- [`../README.md`](../README.md) - short local setup and temporary public-demo instructions.
- [`../Source/asset-transfer-basic/README.md`](../Source/asset-transfer-basic/README.md) - inherited Hyperledger sample documentation. Some folder names and behavior in this upstream-style README are older than this project's current application.
- `Documentation/FYP Report` and `Documentation/Proposal` - academic project documents; they are not loaded by the application.
- `Research Articles` - reference material, not runtime code.

### Web application: `Source/asset-transfer-basic/application-javascript`

- [`../Source/asset-transfer-basic/application-javascript/app.js`](../Source/asset-transfer-basic/application-javascript/app.js) - creates the Express application; configures optional Basic Auth for a public demo, static files, sessions/cookies, URL-encoded form parsing, EJS, the route router and the listener. It binds to `127.0.0.1`; a reverse proxy on the same host can reach it.
- [`../Source/asset-transfer-basic/application-javascript/routes.js`](../Source/asset-transfer-basic/application-javascript/routes.js) - route handlers and the main application logic: authentication, role checks, SQL operations, Fabric Gateway calls, approval queues, validation and view rendering.
- `package.json` - Node dependencies and `start`, `lint` and `pretest` commands.
- `package-lock.json` - exact npm dependency resolution for repeatable installs.
- `database/schema.sql` - creates the `test` database and base tables for users, land, legacy requests, private-file metadata, staged transfer cases, signatures and audit events.
- `database/demo_seed.sql` - inserts a synthetic seller and six sample land rows. It does not create a usable citizen login.
- `wallet/` - runtime Fabric wallet. It contains identities/private keys and must be treated as sensitive generated state; do not commit it, email it or copy it to an untrusted host.
- `private-uploads/` - runtime storage for land photos and deed PDFs. Files are stored outside `public/`; back it up with the database and restrict it to the application service account.
- `node_modules/` - installed npm dependencies; generated locally by npm and not application source.
- Root-level house images are older UI assets; the current EJS pages primarily use assets under `public/`.

#### Views

Templates are under `views/` and are selected by `res.render(...)` in `routes.js`.

| Template | Purpose |
| --- | --- |
| `layout.ejs` | Shared application shell, navigation, auth layout and static CSS/JS links. |
| `partials/alerts.ejs` | Reusable alert rendering for success/error messages. |
| `access_denied.ejs` | Consistent 403 response page with a role-appropriate return link. |
| `admin_login.ejs` | Separate Super Admin sign-in screen. |
| `admin_dashboard.ejs` | Super Admin approval queues and exclusive Patwari account controls. |
| `login_form.ejs` | Citizen login form. |
| `register_user_form.ejs` | Self-registration form for citizen Creator/Reader accounts. |
| `register_new_user_form.ejs` | Registration-submitted/pending-approval message. |
| `display.ejs` | Registry results and publicly visible recent completed purchases. |
| `search_form.ejs`, `search_result.ejs` | Search a parcel by ID and display its styled property details. |
| `asset_history_form.ejs`, `history.ejs` | Request and display blockchain provenance history. |
| `insert_form.ejs`, `update_form.ejs`, `delete_form.ejs` | Submit a new parcel or create owner update/decommission requests for Patwari review. |
| `requested_lands.ejs`, `received_lands.ejs` | Purchase requests sent by and received by a citizen. |
| `user_dashboard.ejs` | Citizen home dashboard with personal records, land-change request statuses and purchase activity. |
| `patwari.ejs` | Separate Patwari workspace with parcel reviews, owner change requests and transfer signing. |
| `purchase_inbox.ejs` | Seller's incoming staged purchase cases; requester identity is hidden until Super Admin approval. |
| `workflow_sign.ejs` | Document review, visible canvas signature and cryptographic-signature confirmation. |
| `workflow_case.ejs`, `workflow_land.ejs` | Transfer case agreement/audit history and parcel documents/review history. |
| `display2.ejs`, `insert_form_1.ejs`, `insert_form_2.ejs`, `login_form_2.ejs`, `update_form_1.ejs`, `display.txt` | Older or alternate templates; do not assume they are active routes. |

#### Static assets

- `public/index.html` is the static landing page. Express static middleware is registered before the route router, so this file normally handles `/`.
- `public/css/enterprise.css`, `landing.css` and `superadmin.css` provide current site styling.
- `public/js/app-shell.js` and `validation.js` provide current browser-side navigation and form validation behavior.
- `public/css`, `public/js`, `public/images`, `public/fonts`, `public/login_stylesheet` and `public/dashboard_stylesheet` also contain legacy/vendor assets. They are served as static files; they do not contain the business rules.

### Smart contract: `Source/asset-transfer-basic/chaincode-javascript`

- `index.js` exports the `AssetTransfer` contract to Fabric's chaincode runtime.
- `lib/assetTransfer.js` implements ledger transactions:
  - `InitLedger` inserts six example assets.
  - `CreateAsset`, `ReadAsset`, `UpdateAsset`, `DeleteAsset` and `TransferAsset` modify/read world state.
  - `AssetExists` and `checkOwner` are helper queries.
  - `GetAllAssets` reads the current state; `GetAssetHistory` reads a key's immutable transaction history.
  - `getattributevalue` reads the submitting X.509 identity's `role` attribute.
- `test/assetTransfer.test.js` contains contract unit tests using Sinon stubs for Fabric's ledger APIs.
- `package.json` defines chaincode dependencies, test and lint commands. `network.sh deployCC` packages this directory and deploys it as chaincode name `basic`.

The contract sorts JSON keys and stringifies deterministically before writing world state. Deleting a key removes its current world-state value; it does not erase the earlier blocks/history.

### Fabric utilities: `Source/test-application/javascript`

- `AppUtil.js` loads the generated `connection-org1.json`/`connection-org2.json` profiles and builds a filesystem or in-memory Fabric wallet.
- `CAUtil.js` constructs a CA client, enrolls the development admin identity and registers/enrolls application identities with a role attribute.
- `routes.js` imports these utilities, reads the Org1 connection profile, creates a Gateway, selects `mychannel`, and obtains the `basic` contract.

### Fabric network: `Source/land-network`

- `network.sh` is the test-network command-line orchestrator (`up`, `createChannel`, `deployCC`, `restart`, `down`).
- `compose/compose-test-net.yaml` defines the orderer, Org1/Org2 peers and CLI container.
- `compose/compose-ca.yaml` defines the three development CAs.
- `compose/compose-couch.yaml` overlays CouchDB state databases for the peers.
- `compose/docker/` and `compose/podman/` contain engine-specific Compose overrides.
- `configtx/configtx.yaml` describes organizations, policies and channel configuration used to create the channel.
- `organizations/ccp-generate.sh` builds connection profiles from `ccp-template.json`/`ccp-template.yaml`. The generated Org1 profile is what `AppUtil.js` reads.
- `organizations/fabric-ca/registerEnroll.sh` bootstraps the development CA identities and MSP material.
- `scripts/` contains the network helpers called by `network.sh`: channel creation, environment setup, chaincode lifecycle deployment, anchor peer configuration and common CLI utilities.
- `addOrg3/` is an optional Fabric tutorial for adding another organization; the application currently uses Org1 and the two-organization test network.
- `prometheus-grafana/` is optional monitoring material; it is not required by the app.
- `Source/bin/` and `Source/config/` are Fabric CLI binaries/configuration expected by `network.sh`. These are generated prerequisites and may not be present in a fresh clone.
- `organizations/`, channel artifacts and generated certificates/keys are runtime network state, not ordinary source files.

## 3. Database model

| Table | Responsibility |
| --- | --- |
| `user` | Citizen and Patwari accounts; CNIC, wallet username, role, scrypt password hash, a value extracted from the wallet private key and verification status. |
| `land_record` | SQL-side land metadata, owner reference and parcel-review state. `land_id` links to the Fabric asset. |
| `workflow_files` | Private land-photo/deed metadata, storage names, MIME types and SHA-256 hashes. |
| `land_change_requests` | Citizen-submitted parcel update/decommission requests, requested data, Patwari decision and status. |
| `property_transfer_cases` | Admin-first purchase cases, signed agreement JSON/hash and current workflow stage. |
| `workflow_case_files` | Links case files to original parcel documents. |
| `workflow_signatures` | Visible PNG, signer, certificate, cryptographic signature and document hash per stage. |
| `workflow_events` | Application audit events for parcel reviews and transfer cases. |
| `buyer_requests`, `transfer_requests` | Legacy request queues retained for old records; new signed cases use `property_transfer_cases`. |
| `schema_migrations` | Reserved migration metadata table; `ensureAdminSchema()` also creates/adds compatibility schema at runtime. |

Status values used by the current route logic:

| Entity | Value | Meaning |
| --- | ---: | --- |
| User `is_verified` | 0 / 1 / 2 | Pending / active / rejected or suspended. |
| Land `verification_status` | 0 | New submission awaiting initial Super Admin review. |
| Land `verification_status` | 3 | Forwarded to Patwari review. |
| Land `verification_status` | 4 | Patwari-approved; awaiting final Super Admin approval. |
| Land `verification_status` | 1 / 2 | Published to Fabric / rejected. |
| Land `verification_status` | 5 | Decommissioned from active ledger state; SQL details and historical evidence are retained. |
| Land change request `status` | `pending` / `processing` | Awaiting Patwari review / claimed while an approval is executing. |
| Land change request `status` | `approved` / `rejected` / `failed` | Applied by Patwari / declined / requires operator reconciliation after an uncertain failure. |
| Transfer case `status` | `admin_review` / `seller_review` | Awaiting Super Admin decision / seller decision; seller sees requester identity only after Admin approval. |
| Transfer case `status` | `seller_sign` / `buyer_sign` / `patwari_sign` | Awaiting the named party's document signature. |
| Transfer case `status` | `completed` | Patwari signature accepted and ownership synchronized to the demo ledger. |
| Transfer case `status` | `admin_rejected` / `seller_rejected` | Case declined before signature completion. |
| Legacy request/transfer statuses | Numeric | Retained for old data; direct legacy transfer approval is disabled. |

`ensureAdminSchema()` adds some newer columns/tables when an older database exists. It does not replace the initial `schema.sql` creation of all base tables.

## 4. Request and component flow

### A. Application startup

1. `app.js` creates Express.
2. If either `PUBLIC_DEMO_USERNAME` or `PUBLIC_DEMO_PASSWORD` is set, both are required. The Basic Auth middleware runs before the app routes. Public mode also requires `SESSION_SECRET` and enables proxy-aware secure cookies.
3. Express serves `public/`, configures session/cookie and URL-encoded body middleware, and selects EJS.
4. `app.js` mounts `routes.js` at `/`. The router's `attachSessionContext` middleware looks up a signed-in user and sets role flags in `res.locals`.
5. The app listens on `PORT`, defaulting to `3001`, on loopback only.

### B. Citizen registration and login

1. `GET /register_user_form` renders the registration form; `POST /register_user` validates the requested Creator/Reader role, CNIC, username and password.
2. Registration attempts to enroll the username with Org1 CA and store the resulting wallet identity in `application-javascript/wallet`.
3. A user row is inserted with a scrypt password hash and `is_verified = 0`. The Super Admin must activate it before normal access.
4. `POST /login_form` loads the SQL account, verifies the scrypt password and active account status, then checks the identity against the wallet's X.509 private key before using Fabric.
5. A successful login writes the user's CNIC into the Express session and routes by the database role: Patwari to `/patwari/dashboard`; Creator/Reader to `/user/dashboard`. Subsequent requests use the session and `attachSessionContext`.

The application-level user password is separate from the Fabric enrollment secret and from the public-demo Basic Auth password.

### C. Land registration and approval

1. A logged-in Creator submits `POST /create_asset` for their own account, or a Patwari submits on behalf of an active Creator selected by CNIC. A description, at least one photo and one PDF deed are required.
2. Multer restricts file count, size and MIME type; the route checks basic file signatures, stores files outside `public/`, and saves their hashes and metadata in `workflow_files`. `submitLandRecordForUser()` creates a SQL row at status `0`; no Fabric asset is created yet.
3. The Super Admin reviews the submission at `/admin/dashboard`. `POST /admin/verify_land` first requires the photo and deed, then forwards it to Patwari by setting status `3`.
4. The Patwari reviews the parcel and files at `/patwari/land/:landId/review`, draws a visible signature, and signs a canonical parcel-review payload using their enrolled Fabric wallet key. Approval sets status `4`; rejection sets status `2`. The signature certificate, hash, visible PNG and audit event are stored in SQL.
5. The Super Admin's second `POST /admin/verify_land` verifies the Patwari signature and owner identity, submits `CreateAsset` to `mychannel/basic`, then marks the row status `1`. Rejection does not submit a Fabric transaction.
6. This SQL/Fabric sequence is not atomic. A failure between ledger submission and SQL update requires operator reconciliation; do not retry blindly.

### D. Read, update and delete

- `GET /display` evaluates `GetAllAssets` and renders `display.ejs`. If Fabric is unavailable, the helper can display verified SQL rows as a fallback.
- `POST /search_asset` evaluates `ReadAsset`; the helper has a verified-SQL fallback if the Fabric lookup fails.
- `POST /history` evaluates `GetAssetHistory`; history is from Fabric, not the SQL metadata table.
- Creator `POST /update_asset` and `POST /delete_asset` create `land_change_requests` for parcels they own; neither route immediately mutates SQL or Fabric. The dashboard shows each request's review status.
- Patwari reviews queued requests at `/patwari/dashboard`. Approval checks current owner/state and open transfers, then applies `UpdateAsset` or `DeleteAsset`; rejections leave the parcel unchanged.
- Decommissioning removes the parcel from active Fabric state but retains the SQL row at status `5`, private evidence and audit history. Public registry results show only active assets.

The Fabric mutation happens before the corresponding SQL update/delete. A process or database failure between those steps can leave the two stores inconsistent; there is no distributed transaction.

### E. Owner change requests

1. A Creator can add a parcel with `POST /create_asset`, but cannot directly update or delete a published parcel.
2. The owner submits update fields through `POST /update_asset` or a decommission request through `POST /delete_asset`. The app verifies ownership, published status, no active transfer and no existing pending, processing or unresolved failed change request.
3. Requests are stored in `land_change_requests` and added to the parcel audit timeline. The owner dashboard shows pending, approved, rejected or failed states.
4. `POST /workflow/land-change/:requestId/decision`, protected by `requirePatwari`, records a Patwari decision. Approval is claimed as `processing` before any Fabric write; uncertain errors become `failed` and block further changes until reconciliation, rather than allowing a blind retry.

### F. Purchase requests and ownership transfer

1. An active Creator sends `POST /land_request` for a published parcel. The app creates a `property_transfer_cases` row in `admin_review`, stores a canonical agreement JSON document and SHA-256 hash, links parcel files, and records an audit event. The buyer's identity is not shown to the seller at this stage.
2. `/requested_lands` shows the buyer that the case is pending. `/received_lands` shows the seller an anonymous requester notice. The Super Admin reviews the case at `/admin/dashboard`.
3. `POST /workflow/case/:caseId/admin-decision` either rejects the case or advances it to `seller_review`. Only after approval does the seller see the buyer's registered username/CNIC and decide whether to proceed.
4. Seller approval advances the case to `seller_sign`; the seller signs the displayed agreement. The case then advances through `buyer_sign` and `patwari_sign`. Each signature includes a drawn PNG and a cryptographic signature over the exact stored agreement hash, with signer certificate and timestamp.
5. At `patwari_sign`, the Patwari's signature triggers `publishCompletedTransfer()`: it checks active seller/buyer Creator accounts, wallet identities and current ledger owner, submits `TransferAsset`, verifies Fabric's new owner, synchronizes SQL ownership and marks the case `completed`.
6. Until that final Patwari step, the buyer dashboard reports Inteqal as pending. `workflow_events` records stage decisions and signatures; case documents and signature images use authorization-checked routes.
7. The agreement is stored as JSON and can be printed/saved from the browser; the app does not generate/store a standalone agreement PDF. This prototype does not perform payments, government identity verification or a legally recognized Inteqal.
8. Legacy direct transfer endpoints (`POST /update_owner`, `POST /update_owner_legacy`, and `POST /admin/verify_transfer`) are disabled. They do not execute ownership changes.

### G. Roles and Patwari administration

- `requireCitizen` admits active Creator/Reader users to citizen routes and redirects Patwari sessions to their separate dashboard.
- `requireLandRegistrar` allows active Creator accounts to submit their own parcels and change requests; a Patwari may submit on behalf of an active Creator and review owner change requests. New parcel publication still requires Patwari review and final Super Admin approval.
- `requireAuthenticatedAppUser` protects read-only search and provenance routes for active citizens and Patwari.
- `requirePatwari` protects `/patwari/dashboard`; Patwari has a separate registrar workspace and cannot access citizen purchase-request actions.
- `requireSuperAdmin` protects the Super Admin dashboard and every Super Admin POST action, including all Patwari account controls.
- Only the Super Admin can create, activate, suspend, promote, demote, reset-password or delete a Patwari account. Promotion is limited to active Creator accounts so their Fabric role attribute remains compatible. Citizen self-registration cannot select the Patwari role, and schema initialization does not promote users based on their username.

## 5. Route map

| Route(s) | Purpose |
| --- | --- |
| `GET /` | Static landing page from `public/index.html`. |
| `GET, POST /login_form` | Citizen sign-in. |
| `GET /register_user_form`, `POST /register_user`, `GET /register_new_user_form` | Citizen self-registration and pending-approval message. |
| `GET /user/dashboard` | Citizen dashboard and personal record overview. |
| `GET /patwari/dashboard`, `GET /patwari` | Patwari-only registrar dashboard (`/patwari` redirects to it). |
| `GET /display` | Registry list and recent completed purchases visible to active users. |
| `GET /insert_form`, `POST /create_asset` | Submit a parcel with required photos and PDF deed for staged Super Admin → Patwari → Super Admin review. |
| `GET /update_form`, `POST /update_asset` | Creator submits an update request; Patwari applies an approved update. |
| `GET /delete_form`, `POST /delete_asset` | Creator submits a decommission request; Patwari applies it while retaining history. |
| `POST /workflow/land-change/:requestId/decision` | Patwari approves or rejects a citizen update/decommission request. |
| `GET /search_form`, `POST /search_asset` | Find one land parcel. |
| `GET /asset_history_form`, `POST /history` | Show chaincode history for a parcel. |
| `GET /update_owner_form`, `POST /update_owner` | Legacy direct transfer UI; POST returns HTTP 410. |
| `GET /requested_lands`, `GET /received_lands`, `POST /land_request` | Buyer/seller views and Admin-first purchase-case creation. |
| `/workflow/case/:caseId/*` | Admin decision, seller decision, party signing, audit view and final Patwari-ledger transfer. |
| `/workflow/land/:landId`, `/workflow/files/:fileId` | Styled parcel profile, transfer/provenance history and authorized private-file retrieval. |
| `GET /admin`, `GET /admin/login`, `POST /admin/login`, `GET /admin/logout`, `GET /admin/dashboard` | Super Admin session and dashboard. |
| `POST /admin/verify_user`, `/admin/reject_user` | Activate or reject a citizen account. |
| `POST /admin/verify_land`, `/admin/reject_land` | Forward to Patwari, final-publish after Patwari signature, or reject a parcel. |
| `POST /workflow/case/:caseId/admin-decision` | Approve/reject an Admin-first purchase case. |
| `POST /admin/verify_transfer`, `/admin/reject_transfer` | Legacy transfer approval is disabled; legacy rejection remains for old pending rows. |
| `POST /admin/patwari/create`, `/admin/patwari/activate`, `/admin/patwari/suspend`, `/admin/patwari/promote`, `/admin/patwari/demote`, `/admin/patwari/reset_password`, `/admin/patwari/delete` | Super Admin Patwari account management. |
| `GET /logout` | Destroy the citizen session. |
| `POST /update_owner_legacy`, `POST /cancel_request_legacy` | Retired compatibility endpoints; return HTTP 410. |

## 6. Important current gaps

These are implementation facts to keep in mind when developing or operating a fresh deployment:

1. **Sample-ledger bootstrap check:** login checks `AssetExists('asset1')`, but `InitLedger()` creates `land1` through `land6`, not `asset1`. If `asset1` is absent, a login can call `InitLedger()` again and rewrite those sample IDs.
2. **SQL and ledger seed mismatch:** `demo_seed.sql` assigns `land1`-`land6` to a synthetic SQL seller and leaves them pending. `InitLedger()` independently creates those same IDs with different owner names. Admin approval tries `CreateAsset`, which will fail if the ledger already contains the ID. Reconcile/replace the sample seed before relying on the approval flow.
3. **Registrar action scope:** Patwari may submit a record for an active Creator and conduct the staged reviews. Other legacy registrar actions are guarded in Express; chaincode does not enforce the full app role matrix, including Patwari-only transfer authorization.
4. **Development credentials/configuration:** database connections in `routes.js` use local MySQL root with an empty password. The Super Admin route has development fallback credentials. Replace these with environment-based configuration and a least-privilege database account before any real deployment.
5. **Private-key handling:** registration stores a value extracted from the wallet's X.509 private key in `user.private_key`; login compares it with the wallet identity. Treat the database as containing signing-key material and replace this design before production.
6. **Session storage:** sessions use Express's default in-memory store. A restart loses active sessions and the store is not suitable for a multi-instance deployment.
7. **Authorization boundary:** several ownership checks live in Express routes. The chaincode itself does not enforce owner authorization for every mutation; do not expose direct chaincode invocation to untrusted clients.
8. **Registration fallback:** if Fabric CA enrollment fails, registration can store a placeholder pending wallet key. That account cannot perform Fabric operations until it has a real enrolled identity.
9. **Identity-document scans:** the seller sees the approved buyer's registered username and CNIC, but the app does not collect or display a scanned identity document. Do not upload real identity documents to this demo.
10. **Private workflow storage:** the SQL tables contain workflow metadata/signatures, while originals are in `application-javascript/private-uploads/`. Back up both; restoring only one side can leave unavailable files or orphaned records.

## 7. Developer commands

Run npm commands from the relevant package directory:

```sh
# Web application
cd Source/asset-transfer-basic/application-javascript
npm ci
npm start
npm run lint

# Chaincode
cd Source/asset-transfer-basic/chaincode-javascript
npm ci
npm test
npm run lint
```

The chaincode package test suite uses mocked Fabric state. It does not start Docker, MySQL or the web application. For an end-to-end check, start the network, deploy chaincode, initialize the SQL schema, start the app and exercise the approval workflow with synthetic data.
