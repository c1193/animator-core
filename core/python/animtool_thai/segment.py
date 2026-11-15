"""Thai word segmentation with PyThaiNLP newmm.

CLI contract: JSON {"texts": [...], "dicts": [...]} on stdin,
JSON {"segments": [[...], ...]} on stdout. Segments rejoin to the exact input.
"""

import json
import sys

from pythainlp.corpus import thai_words
from pythainlp.tokenize import word_tokenize
from pythainlp.util import dict_trie


def read_dict(path: str) -> set[str]:
    words = set()
    with open(path, encoding="utf-8") as f:
        for line in f:
            w = line.strip()
            if w and not w.startswith("#"):
                words.add(w)
    return words


def segment(texts: list[str], dict_paths: list[str]) -> list[list[str]]:
    extra: set[str] = set()
    for p in dict_paths:
        extra |= read_dict(p)
    trie = dict_trie(set(thai_words()) | extra)
    return [word_tokenize(t, custom_dict=trie, engine="newmm", keep_whitespace=True) for t in texts]


def main() -> int:
    req = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    out = {"segments": segment(req["texts"], req.get("dicts", []))}
    sys.stdout.buffer.write(json.dumps(out, ensure_ascii=False).encode("utf-8"))
    sys.stdout.buffer.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
