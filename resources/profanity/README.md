# eCollab profanity dictionaries

The moderation engine reads `en.txt` and `fil.txt` from this directory.
Install or refresh them by running:

```bash
php scripts/sync-profanity-dictionaries.php
```

Upstream source: [LDNOOBWV2 profanity lists](https://github.com/LDNOOBWV2/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words_V2)

License: CC0 1.0 Universal. The sync script also downloads the upstream license
text as `UPSTREAM-LICENSE.txt`.

The upstream project documents 75 languages and more than 50,000 expressions;
this integration currently loads English and Filipino only. Lists are not a
definitive policy: review questionable terms and false positives before
production enforcement. Facilitator-approved entries are stored separately in
MariaDB and are never written into the upstream files.
