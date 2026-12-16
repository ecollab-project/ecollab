# Profanity moderation acceptance checks

## Automated checks
- PHP syntax checks cover the moderation service, channel message service,
  Ratchet chat server, channel send/report APIs, DM send APIs, facilitator
  review APIs, dictionary sync script, and normalization regression test.
- `php tests/profanity-normalization.php` checks punctuation insertion,
  whitespace-separated letters, leetspeak, repeated characters, and
  false-positive boundaries.

## Manual integration checks before release
1. Send a blocked term in a channel; confirm it is rejected and not persisted.
2. Edit an existing channel message to contain a blocked term; confirm the
   edit is rejected and the original content remains.
3. Send blocked text in a one-to-one DM and group DM; confirm neither message
   is persisted or delivered.
4. Report a bypassed channel message; confirm scan metadata is attached to
   the report for facilitator review.
5. Confirm a missed term as the server facilitator; verify it is added only
   to that server's custom dictionary and the reported message is removed.
6. Dismiss a false-positive report with an exemption; verify the exemption
   applies only to that server and does not alter the upstream dictionary.
7. Confirm a non-facilitator cannot approve terms or dismiss reports.
8. Apply migration 019 on a disposable database and verify rollback using a
   database backup/restore, not by deleting production rows.

## Explicitly out of scope in this branch
Document body text, document comments, and uploaded attachment contents are
not scanned yet. Add format-specific extraction, resource limits, and tests
before advertising those surfaces as covered.
