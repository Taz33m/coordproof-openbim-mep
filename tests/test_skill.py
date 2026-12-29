"""The published agent workflow is for local review only."""

import re
from pathlib import Path

SKILL = Path(__file__).resolve().parents[1] / "skills" / "ifc-clash-review"


def test_review_skill_uses_only_local_commands():
    instructions = (SKILL / "SKILL.md").read_text()
    # Inspect every fenced example regardless of its language label.
    fence = r"(?m)^[ \t]*(?:`{3,}|~{3,}).*$"
    sections = re.split(fence, instructions)
    assert len(sections) >= 3 and len(sections) % 2 == 1
    for example in sections[1::2]:
        block = example.strip()
        assert block == "mktemp -d" or block.startswith(
            ("coordproof compare ", "coordproof review ", "coordproof clash ")
        )
        assert not re.search(r"[;&|`$<>\n]", block.replace("<fresh-directory>", ""))
    for path in (SKILL / "SKILL.md", SKILL / "agents" / "openai.yaml"):
        assert not re.search(
            r"https?://|\b(?:git|curl|wget|pip3?|npx|PYTHONPATH)\b",
            path.read_text(),
            re.IGNORECASE,
        )
