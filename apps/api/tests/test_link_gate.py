"""Link status never hides missing or failed denial coverage."""
import json
import subprocess
import sys
from pathlib import Path

import pytest


@pytest.mark.parametrize("status", ["active", "retired"])
@pytest.mark.parametrize("results,ok", [
    ([], False), (["passed"], True), (["failed"], False), (["passed", "failed"], False),
])
def test_required_link_coverage(tmp_path, status, results, ok):
    script = Path(__file__).resolve().parents[3] / "scripts/link_gate.py"
    doc, report = tmp_path / "links.md", tmp_path / "api.json"
    doc.write_text(f"## 3. Links\n| L20 | A | B | Both | policy | request | test | {status} |\n")
    report.write_text(json.dumps({"results": [
        {"test": str(i), "links": ["L20"], "outcome": r} for i, r in enumerate(results)
    ]}))
    result = subprocess.run([sys.executable, script, "--doc", doc, "--pytest", report], capture_output=True, text=True)
    assert result.returncode == (0 if ok else 1), result.stderr
    assert ("Link gate passed" if ok else "Link gate FAILED") in result.stdout
