# Security Specification — Monitor de Calidad y ANS TI

## 1. Data Invariants
1. Every document in `audit_tickets`, `action_plans`, and `ingested_reports` MUST have an `ownerId` equal to `request.auth.uid` on creation and immutable across updates.
2. Every write requires `request.auth != null && request.auth.token.email_verified == true`.
3. `createdAt` MUST equal `request.time` on creation and remain immutable on updates. `updatedAt` MUST equal `request.time` on creation and updates.
4. All document IDs (`ticketDocId`, `planId`, `reportId`) MUST satisfy `^[a-zA-Z0-9_\-]+$` with length `<= 128`.
5. Terminal state locking: once `Estado_Accion == 'Cerrada'` or `Estado_Ticket == 'Cerrado'`, non-admin users cannot mutate state without admin override (`isAdmin()`).
6. List queries MUST evaluate `resource.data.ownerId == request.auth.uid` directly in the rules (never client-delegated).

## 2. Dirty Dozen Payloads (Denied by Rules)
1. Unauthenticated read/list on `audit_tickets` -> `PERMISSION_DENIED`.
2. Unverified email (`email_verified: false`) creating `audit_tickets` -> `PERMISSION_DENIED`.
3. Identity spoofing (`ownerId: "other-uid"`) on create -> `PERMISSION_DENIED`.
4. Shadow/ghost field injection (`isVerified: true` extra key) on create -> `PERMISSION_DENIED`.
5. Client-forged `createdAt` timestamp (`!= request.time`) -> `PERMISSION_DENIED`.
6. Oversized `Ticket_ID` (`> 40` chars) or `generatedTemplate` (`> 4000` chars) -> `PERMISSION_DENIED`.
7. Invalid `Puntaje_Calidad` (`150` or `-10`) -> `PERMISSION_DENIED`.
8. Invalid enum `Frente: "Nivel 3"` -> `PERMISSION_DENIED`.
9. Malformed document ID (`"../../evil"` or `150`-char junk string) -> `PERMISSION_DENIED`.
10. Modifying immutable `ownerId` or `createdAt` during update -> `PERMISSION_DENIED`.
11. Unpermitted `affectedKeys` during update (e.g. changing `Puntaje_Calidad` via status update) -> `PERMISSION_DENIED`.
12. Mutating an `action_plans` document after `Estado_Accion == 'Cerrada'` as non-admin -> `PERMISSION_DENIED`.
