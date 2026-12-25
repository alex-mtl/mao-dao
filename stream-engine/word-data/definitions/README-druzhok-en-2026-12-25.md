# English wide dictionary — 38,360 words

Guess vocabulary for Guess the Word: common English lemmas of **any part of
speech**, exactly **38,360** words. Secret words remain **nouns only**.

## Files

- `vocab.txt` — 38,360 guessable lemmas, most frequent first (row order is
  the future embedding-matrix order).
- `meta.json` — aliases (28,106 inflected/British forms -> lemma),
  secret pools by difficulty, hint categories, Zipf frequency of every word,
  `hint_limit: 20000`.
- `embeddings_fp16.npy` — 38,359 x 1024 float16 normalized matrix, BAAI/bge-large-en-v1.5 over `word — definition`, rows in vocab order
- `definitions.txt` — `word — definition` lines in vocab order, embedding input
- `definitions.json` — same with source of each definition
- `secret_nouns.txt` — 6,524 secret nouns
  (easy 1,286, medium 1,354, hard 3,884).
- `valid_nouns.txt` — 23,269 vocabulary words that are common singular
  nouns; for validating setter/host custom secret words against the wide
  dictionary.
- `report.json` — build statistics and sanity checks.

## How it was built

- Sources: wordfreq (frequencies), WordNet 3.0 (lemmas/parts of speech),
  better-profanity (excluded from the guess vocabulary).
- A lemma enters the vocabulary if WordNet knows it as a common (not
  proper-name-only) lemma of some part of speech; selection order is the
  wordfreq order of its most frequent surface form. Length 3-20, plus `ox`
  and `ax`.
- Aliases map inflected forms to lemmas (`dogs -> dog`, `children -> child`)
  and common British spellings to American lemmas (`colour -> color`).
- Secrets are singular common nouns, at most 20 letters, whose noun sense
  is attested and at least 10% of the word's tagged uses; the embedding is
  anchored by the noun definition, so the noun sense need not dominate the
  bare word. No proper names, gerunds/plurals or family block list words;
  tiers by Zipf (easy >= 4.4, medium 3.9-4.4, hard 2.4-3.9).

## Not included

Integration into the live engine (valid_nouns check for English, hint filtering). This package is not yet deployed.
