"""The published agent workflow is for local review only."""

import re
from pathlib import Path

SKILL = Path(__file__).resolve().parents[1] / "skills" / "ifc-clash-review"


def test_review_skill_uses_only_local_commands():
    instructions = (SKILL / "SKILL.md").read_text()
    blocks = re.findall(r"```sh\n *(.*?)\n *```", instructions, re.DOTALL)
    assert blocks
    for block in blocks:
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
