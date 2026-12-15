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
