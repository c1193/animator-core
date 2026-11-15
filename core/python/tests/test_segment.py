import json
import subprocess
from pathlib import Path

from animtool_thai.segment import segment

CORE_DICT = str(Path(__file__).resolve().parents[2] / "thai" / "dict.txt")

MIXED = ["ระบบนำเสนอข้อมูลแบบเรียลไทม์ที่น่าเชื่อถือและติดตั้งง่าย", "ต่ออายุ 30 วันก่อน (DocuSign)", "ดูแดชบอร์ด"]


def test_rejoins_exactly():
    for t, segs in zip(MIXED, segment(MIXED, [CORE_DICT])):
        assert "".join(segs) == t


def test_known_words_whole():
    segs = segment([MIXED[0]], [])[0]
    for w in ["นำเสนอ", "เรียลไทม์", "น่าเชื่อถือ", "ติดตั้ง"]:
        assert w in segs


def no_break_inside(text, segs, word):
    i, n, cuts = text.index(word), 0, []
    for s in segs:
        n += len(s)
        cuts.append(n)
    return not any(i < c < i + len(word) for c in cuts)


def test_digits_and_english_whole():
    # newmm keeps a non-Thai run with its brackets as one token: "(DocuSign)".
    segs = segment([MIXED[1]], [])[0]
    assert "30" in segs
    assert no_break_inside(MIXED[1], segs, "DocuSign")
    assert not no_break_inside("(DocuSign)", ["(Docu", "Sign)"], "DocuSign")


def test_custom_dict_adds_word():
    assert "แดชบอร์ด" not in segment([MIXED[2]], [])[0]
    assert "แดชบอร์ด" in segment([MIXED[2]], [CORE_DICT])[0]


def test_dict_file_skips_blanks_and_comments(tmp_path):
    d = tmp_path / "d.txt"
    d.write_text("# comment line\n\n  แดชบอร์ด  \n#แดช\n", encoding="utf-8")
    assert segment(["ดูแดชบอร์ด"], [str(d)])[0] == ["ดู", "แดชบอร์ด"]


def test_empty_text_and_whitespace_kept():
    a, b = segment(["", "ดู  แดชบอร์ด "], [CORE_DICT])
    assert a == []
    assert "".join(b) == "ดู  แดชบอร์ด "


def test_cli_json_roundtrip():
    payload = json.dumps({"texts": MIXED, "dicts": [CORE_DICT]}, ensure_ascii=False).encode("utf-8")
    out = subprocess.run(["animtool-thai-segment"], input=payload, capture_output=True, check=True)
    assert json.loads(out.stdout.decode("utf-8")) == {"segments": segment(MIXED, [CORE_DICT])}
