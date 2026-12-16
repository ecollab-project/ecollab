# eCollab profanity dictionaries

The repository vendors the upstream `en.txt` and `fil.txt` word lists in this
directory so the detector has a baseline immediately after checkout.

Install or refresh them from the upstream source with:

```bash
php scripts/sync-profanity-dictionaries.php
```

Upstream source: [LDNOOBWV2 profanity lists](https://github.com/LDNOOBWV2/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words_V2)

License: CC0 1.0 Universal; see `UPSTREAM-LICENSE.txt`.

The upstream project documents 75 languages and more than 50,000 expressions.
This integration currently loads English and Filipino only (upstream lists
document 12,996 English and 165 Filipino entries). Lists are not a definitive
policy: review questionable terms and false positives before production
enforcement. Facilitator-approved entries are stored separately in MariaDB
and are never written into the upstream files.

## Current enforcement coverage

The PHP moderation service is called before persistence for channel messages,
message edits, one-to-one direct messages, and group direct messages. Channel
messages use the channel's server-scoped terms; direct and group DMs use the
global dictionary because those conversations do not belong to a server.

The facilitator-reviewed report flow can add a confirmed term to the
appropriate server dictionary or exempt a false-positive term for that server.
These decisions are kept in MariaDB with reviewer/report provenance.

**Not covered yet:** document body text, document comments, and the contents of
uploaded attachments. Uploading a file is not the same as scanning its contents;
those formats need safe text extraction and their own size/type limits before
they can be included. Do not describe this feature as scanning every file or
document until those paths are implemented and tested.

Apply database migration `019_profanity_moderation.sql` before deploying code
that queries facilitator terms or report scan metadata. Run the focused checks
with:

```bash
php tests/profanity-normalization.php
```
