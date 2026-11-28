"""Exact Thirukkural verse lookup from a locally supplied HTML edition."""

from html.parser import HTMLParser
from pathlib import Path
import re


_KURAL_REQUEST = re.compile(
    r"\b(?:thiru\s*-?\s*k{1,2}ural|tiru\s*-?\s*k{1,2}ural|kural)\b|திருக்குறள்|குறள்",
    re.I,
)
_NUMBER = re.compile(r"[0-9௦-௯]+")
_TAMIL_DIGITS = str.maketrans("௦௧௨௩௪௫௬௭௮௯", "0123456789")


class _VerseRows(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self._row: list[str] | None = None
        self.rows: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() == "tr":
            self._row = []
        elif tag.lower() == "br" and self._row is not None:
            self._row.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag.lower() == "tr" and self._row is not None:
            self.rows.append("".join(self._row))
            self._row = None

    def handle_data(self, data: str) -> None:
        if self._row is not None:
            self._row.append(data)


def _load_verses(source: Path) -> dict[int, str]:
    parser = _VerseRows()
    parser.feed(source.read_text(encoding="utf-8-sig"))
    verses: dict[int, str] = {}
    for row in parser.rows:
        match = re.search(r"(\d{1,4})\s*$", row)
        if not match:
            continue
        row_without_number = row[: match.start()].rstrip()
        lines = [re.sub(r"\s+", " ", line).strip() for line in row_without_number.splitlines()]
        couplet_lines = [line for line in lines if line and not re.fullmatch(r"\d{1,4}", line)]
        if len(couplet_lines) < 2:
            continue
        number = int(match.group(1))
        if 1 <= number <= 1330:
            verses[number] = "\n".join(couplet_lines[:2])
    return verses


def answer_thirukkural_request(
    message: str,
    source_dir: str | Path = "data/raw/books",
    *,
    in_thirukkural_context: bool = False,
) -> str | None:
    """Return an exact verse for a Kural request, or None for other prompts."""
    number_only = re.fullmatch(r"\s*[0-9௦-௯]+\s*[?.!]*\s*", message)
    if not _KURAL_REQUEST.search(message) and not (in_thirukkural_context and number_only):
        return None

    number_match = _NUMBER.search(message)
    number = int(number_match.group().translate(_TAMIL_DIGITS)) if number_match else 1
    if not 1 <= number <= 1330:
        return "திருக்குறளில் 1 முதல் 1330 வரை 1,330 குறள்கள் உள்ளன. எந்தக் குறளைத் தேடுகிறீர்கள்?"

    directory = Path(source_dir)
    candidates = sorted(
        path for path in directory.rglob("*")
        if path.is_file() and path.suffix.lower() in {".html", ".htm"}
    ) if directory.is_dir() else []
    candidates.sort(key=lambda path: ("kural" not in path.name.lower(), path.name.lower()))
    for source in candidates:
        try:
            verse = _load_verses(source).get(number)
        except (OSError, UnicodeError):
            continue
        if verse:
            return f"திருக்குறள் {number}:\n{verse}"
    return (
        "இந்த எண்ணுக்கான குறளைச் சரிபார்க்க உள்ளூர் திருக்குறள் HTML கோப்பு கிடைக்கவில்லை. "
        "`data/raw/books/` கோப்புறையில் thirukkural.html சேர்த்த பிறகு மீண்டும் கேளுங்கள்."
    )
