#!/usr/bin/env python3
"""Make word-data/built/en from Дружок's "wide English" package (2026-12-25).

The package is finished: the guess vocabulary (lemmas of any part of speech), a definition-based matrix
(BAAI/bge-large-en-v1.5 over "word — definition", 1024-dim), noun-only secrets and the nouns a viewer may pick.
This script only checks that its files agree with each other and copies them under the names the game reads.

Usage: apply_package_en.py <unpacked en-wide-38360 dir> <built/en dir>"""

import json
import os
import sys

import numpy as np


def lines(path):
    with open(path, encoding="utf-8") as f:
        return [w.strip() for w in f if w.strip()]


def write_lines(path, words):
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write("".join(w + "\n" for w in words))


def main(pkg, out):
    words = lines(os.path.join(pkg, "vocab.txt"))
    emb = np.load(os.path.join(pkg, "embeddings_fp16.npy"))
    secret = lines(os.path.join(pkg, "secret_nouns.txt"))
    nouns = lines(os.path.join(pkg, "valid_nouns.txt"))
    with open(os.path.join(pkg, "meta.json"), encoding="utf-8") as f:
        meta = json.load(f)
    vocab = set(words)
    assert emb.shape[0] == len(words) == len(vocab) and len(words) < 65536, "matrix rows != words"
    assert emb.dtype == np.float16 and not np.isnan(emb).any()
    norms = np.linalg.norm(emb.astype(np.float32), axis=1)
    assert abs(norms.min() - 1) < 1e-2 and abs(norms.max() - 1) < 1e-2, "rows not normalized"
    definitions = lines(os.path.join(pkg, "definitions.txt"))
    assert [d.split(" — ")[0] for d in definitions] == words, "matrix input is not in vocab order"
    assert set(secret) <= set(nouns) <= vocab, "secrets / nouns outside the vocabulary"
    assert {w for p in meta["pools"].values() for w in p} == set(secret), "pools != secret_nouns"
    assert all(lemma in vocab and a not in vocab for a, lemma in meta["aliases"].items()), "bad aliases"

    # the slot is the game's normal level; the package calls it "wide"
    meta["level"] = "normal"
    meta["model"] = "BAAI/bge-large-en-v1.5"
    meta["embeddings"] = "BAAI/bge-large-en-v1.5 over 'word — definition' (word-data/definitions)"

    os.makedirs(out, exist_ok=True)
    write_lines(os.path.join(out, "vocab.txt"), words)
    write_lines(os.path.join(out, "secret_nouns.txt"), secret)
    write_lines(os.path.join(out, "valid_nouns.txt"), nouns)
    np.save(os.path.join(out, "embeddings.npy"), emb)
    with open(os.path.join(out, "meta.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump(meta, f, ensure_ascii=False, separators=(",", ":"))
    print(f"vocab {len(words)} x {emb.shape[1]}, secret {len(secret)}, valid nouns {len(nouns)}, "
          f"pools { {t: len(v) for t, v in meta['pools'].items()} }, aliases {len(meta['aliases'])}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
