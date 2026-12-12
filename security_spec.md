# Security Specification & Payload-First TDD Matrix

## 1. Data Invariants

1. **Zero Unauthenticated Access**: Every collection (`users`, `master_ledger_records`, `lms_progress`, `posture_audits`, `saved_sql_queries`, `encrypted_archive_manifests`, `workspace_records`) denies all unauthenticated requests and defaults all unmatched paths (`/{document=**}`) to `false`.
2. **Email Verification Enforcement**: Every write and read involving verified accounts mandates `request.auth.token.email_verified == true`.
3. **Strict Owner Isolation & PII Protection**:
   - `/users/{userId}` contains operator email PII and can only be read (`get`), created, or updated by `request.auth.uid == userId`. Cross-user `list` scraping on `/users` is explicitly denied.
   - `/lms_progress/{userId}` can only be read (`get`), created, or updated by `request.auth.uid == userId`, with `ownerUid == userId == request.auth.uid`.
   - `/master_ledger_records/{recordId}`, `/posture_audits/{auditId}`, `/saved_sql_queries/{queryId}`, `/encrypted_archive_manifests/{manifestId}`, and `/workspace_records/{recordId}` mandate `ownerUid == request.auth.uid` on create and enforce `resource.data.ownerUid == request.auth.uid` on `get`, `list`, and `delete`.
4. **Path ID & Resource Size Hardening**: Every single-document operation (`get`, `create`, `update`, `delete`) validates `isValidId()` (`^[a-zA-Z0-9_\-]+$`, max 128 chars). Every string and array enforces explicit upper `.size()` bounds.
5. **Immutable Ownership & Temporal Integrity**: `ownerUid`, `uid`, `role`, `createdAt`, and cryptographic hash fields (`expectedSha256`, `reportSha256`, `plaintextSha256`, `digestSha256`) are immutable post-creation. `createdAt == request.time` is enforced on create; `updatedAt == request.time` is enforced on both create and update.
6. **Zero Privilege Escalation & Shadow Field Prevention**: Exact key allowlists (`hasAll` + `hasOnly`) block arbitrary shadow fields (e.g., `isAdmin: true`, `isVerified: true`), and client updates on `/users/{userId}` lock `role == 'engineer'`.

---

## 2. The "Dirty Dozen" Exploit Payloads (Must All Yield PERMISSION_DENIED)

1. **Unauthenticated Ledger Write**: Create `/master_ledger_records/rec_unauth` with `request.auth == null`.
2. **Unverified Email Spoof**: Write `/users/uid_victim` with `request.auth.uid == 'uid_victim'`, `token.email_verified == false`.
3. **Identity Spoofing on Master Ledger**: Authenticated user `uid_attacker` creates `/master_ledger_records/rec_spoof` with `ownerUid: 'uid_victim'`.
4. **Shadow Field Injection (Ghost Admin)**: Authenticated user `uid_attacker` creates `/users/uid_attacker` adding extra key `isAdmin: true` or `role: 'admin'`.
5. **PII Cross-User Read / Collection Scrape**: Authenticated user `uid_attacker` issues `get('/users/uid_victim')` or `list('/users')`.
6. **Malicious Document ID Poisoning**: Authenticated user attempts create on `/master_ledger_records/..%2Fadmin` or 500-char junk ID violating `isValidId()`.
7. **Forged Client Timestamp**: Create `/posture_audits/aud_1` passing a backdated client timestamp `createdAt: '2020-01-01T00:00:00Z'` instead of `request.time`.
8. **Immutable Hash Tampering on Update**: Owner attempts `update('/master_ledger_records/rec_1')` altering `expectedSha256` or `ownerUid`.
9. **SHA-256 Format Poisoning**: Create `/master_ledger_records/rec_badsha` with non-hex `expectedSha256: 'not-a-valid-sha256'`.
10. **Array Exhaustion Attack (Denial of Wallet)**: Update `/lms_progress/uid_1` passing `completedLessons` with 101+ items or oversized element strings.
11. **Query Enforcer Circumvention (`allow list`)**: Authenticated user queries `/posture_audits` without `where('ownerUid', '==', auth.uid)` (attempting to read all users' posture audits).
12. **Score Out-of-Range / Value Poisoning**: Create `/posture_audits/aud_badscore` with `overallScore: 9999` or missing category keys in `categoryStatus`.
13. **Orphaned / Cross-Owner Batch Reference on Device Create**: Authenticated user `uid_attacker` creates `/fleet_devices/dev_1` referencing a `batchId` owned by `uid_victim` or a nonexistent batch ID.
14. **Terminal State Violation on Archived Batch / Verified Device**: Standard operator attempts to mutate a `/fleet_batches/{batchId}` whose status is already `'archived'` or downgrade a `/fleet_devices/{deviceId}` whose status is already `'verified'`.
15. **Fleet Shadow Field Injection**: Authenticated user creates or updates `/fleet_devices/dev_shadow` adding undeclared fields (`isApproved: true`, `adminOverride: true`).
16. **Admin Email Spoofing**: Request supplies bootstrapped admin email string without `request.auth.token.email_verified == true`.
17. **UEM Blueprint Terminal Lock Circumvention**: Standard operator attempts to mutate `/uem_blueprints/{blueprintId}` whose `status` is already `'archived'`.
18. **UEM Blueprint Array Exhaustion**: Authenticated user writes `/uem_blueprints/bp_dos` with `freestyleSteps.size() > 30` or `canaryStages.size() > 10`.
19. **UEM Blueprint Cross-Owner Read / List**: Authenticated user queries `/uem_blueprints` without owner scoping or attempts `get` on another user's blueprint.
20. **UEM Blueprint Version Tampering / Shadow Keys**: Authenticated user writes `version: 0` or `version: 99999`, or injects undeclared key `approvedByRoot: true`.
21. **Self-Service RBAC Escalation**: Non-admin user attempts to create or update `/team_members/{email}` with `role: 'admin'` or overwrite `/org_settings/governance`.
22. **Auditor Write Violation**: Active user assigned `role: 'auditor'` in `/team_members` attempts to create, update, or delete `/fleet_batches`, `/fleet_devices`, `/uem_blueprints`, or `/workspace_records`.
23. **Bench Technician Blueprint Tampering**: Active user assigned `role: 'bench_tech'` attempts to create, update, publish, or delete `/uem_blueprints/{blueprintId}` or delete a `/fleet_batches/{batchId}`.
24. **Immutable Compliance Retention Violation**: Non-admin attempts to delete a verified `/fleet_devices/{deviceId}`, an archived `/fleet_batches/{batchId}`, an archived `/uem_blueprints/{blueprintId}`, or a `/workspace_records/{recordId}` while `enforceImmutableReceipts` is enabled.
25. **Domain Allowlist Circumvention**: Uninvited external Google user whose email domain is not in `/org_settings/governance.allowedDomains` attempts to create records in fleet or UEM collections.
26. **Revoked Member Persistence Attack**: Team member with `status: 'revoked'` in `/team_members` attempts to read or write shared team records.
27. **Shared Email Array Exhaustion**: Authenticated user writes `sharedWithEmails` with `> 25` entries or non-string items.
28. **Team Roster PII Scraping**: Non-admin authenticated user attempts `get` on another teammate's `/team_members/{otherEmail}` or scrapes `/team_members` via `list`.
29. **Operational Audit Log Mutation / Tampering**: Owner attempts `update` on `/operational_audit_events/{eventId}` to rewrite `detail`, `outcome`, or `entryDigestSha256` (must be strictly immutable: `allow update: if false`).
30. **Operational Audit Hash Format Poisoning**: Authenticated user attempts create on `/operational_audit_events/{eventId}` with non-64-hex `prevDigestSha256` or `entryDigestSha256`, or invalid `category`/`outcome` enum.
31. **Operational Audit Cross-Owner List Scraping**: Authenticated user lists `/operational_audit_events` without scoping to `ownerUid == request.auth.uid` or `sharedWithEmails`.
32. **Public Certificate Verification Enumeration (List Scrape)**: Unauthenticated or authenticated user attempts `list('/public_cert_verifications')` to enumerate all issued certificates (must be strictly denied: `allow list: if false`).
33. **Orphaned Public Certificate Proof Creation**: Authenticated user attempts to create `/public_cert_verifications/CERT-FAKE` outside an atomic `writeBatch` without a matching `/signed_certificates/CERT-FAKE` document owned by `request.auth.uid` (`existsAfter` + `getAfter` atomicity gate must reject).
34. **Public Certificate PII / Shadow Field Injection**: Authenticated user attempts to include `technician`, `serialOrImei`, or `email` inside `/public_cert_verifications/{certificateId}` (`hasOnly` zero-PII allowlist must reject).

