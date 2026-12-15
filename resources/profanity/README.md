# eCollab profanity dictionaries

The moderation engine reads `en.txt` and `fil.txt` from this directory when present.
These are upstream word lists, not the facilitator-managed additions.

Source: LDNOOBWV2/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words_V2
Repository: https://github.com/LDNOOBWV2/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words_V2
License: CC0-1.0 (see upstream LICENSE)

To install or refresh the source lists, download the upstream `data/en.txt` and
`data/fil.txt` files into this directory and retain the upstream license/source
notice in the distribution. Review language-specific false positives before
enabling enforcement in production. Facilitator-approved entries are stored in
MariaDB and never written back into upstream files.
