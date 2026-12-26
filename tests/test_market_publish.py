import json
import os
import shutil
import subprocess
import tempfile
import textwrap
import time
import unittest
from pathlib import Path

from market_publish import needs_publish
from test_market import SECRET, feed


ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = (ROOT / ".github/workflows/market-sync.yml").read_text()


class PublicationTests(unittest.TestCase):
    def test_heartbeat_and_key_order(self):
        before = {"generated": 1000, "summary": {"a": 1, "b": 2}}
        after = {"summary": {"b": 2, "a": 1}, "generated": 2000}
        self.assertFalse(needs_publish(before, before))
        self.assertFalse(needs_publish(before, after))

    def test_utc_rollover_refreshes_chart_ranges(self):
        self.assertTrue(needs_publish({"generated": 86_399_999}, {"generated": 86_400_000}))

    def test_same_timestamp_correction(self):
        before = {"generated": 1000, "history": {"item": [{"price": 1}]}}
        after = {"generated": 1000, "history": {"item": [{"price": 2}]}}
        self.assertTrue(needs_publish(before, after))

    def test_workflow_gates(self):
        self.assertIn("  workflow_dispatch:", WORKFLOW)
        self.assertIn("    - cron: '7,22,37,52 * * * *'", WORKFLOW)
        self.assertIn("    if: github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'\n", WORKFLOW)
        self.assertIn("  group: ncme-market-sync\n  cancel-in-progress: false", WORKFLOW)
        self.assertIn("      publish: ${{ steps.market.outputs.publish }}", WORKFLOW)
        self.assertEqual(WORKFLOW.count("if: steps.market.outputs.publish == 'true'"), 2)
        self.assertIn("    needs: sync-market\n    if: needs.sync-market.outputs.publish == 'true'", WORKFLOW)
        self.assertNotIn("contents: write", WORKFLOW)

    def test_offline_build_step(self):
        # Exercise the actual workflow commands with local fixtures in place of HTTP.
        step = WORKFLOW.split("id: market\n", 1)[1].split("run: |\n", 1)[1]
        script = textwrap.dedent(step.split("\n      - name:", 1)[0])
        fake_download = """
        curl() {
          for arg in "$@"; do
            case "$arg" in -L|--location*) return 1 ;; esac
          done
          case "${!#}" in
            "$EXPECTED_PAGES")
              cp baseline.json "${@: -2:1}"
              printf '%s' "$BASELINE_STATUS" ;;
            https://wiki.settlers-mc.org/data/market.json)
              cp fixture.json "${@: -2:1}"
              printf '200' ;;
            *) return 1 ;;
          esac
        }
        """
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ("market_engine.py", "market_input.py", "market_publish.py", "public_items.json"):
                shutil.copy(ROOT / name, root)
            source = root / "fixture.json"
            baseline = root / "baseline.json"
            output = root / "outputs"
            now = time.time_ns() // 1_000_000
            source.write_text(json.dumps(feed(now)))
            baseline.write_text(json.dumps({
                "generated": now - 1,
                "summary": {"registered_items": 12, "total_transactions": 24, "transactions_7d": 3},
            }))

            def run(expected, force="false", repository="Heavy-Metalist/NCAM", status="200"):
                output.write_text("")
                project = repository.split("/", 1)[-1]
                env = dict(os.environ, GITHUB_OUTPUT=str(output), FORCE_DEPLOY=force,
                           GITHUB_REPOSITORY=repository, BASELINE_STATUS=status, TMPDIR=str(root),
                           EXPECTED_PAGES=f"https://heavy-metalist.github.io/{project}/data/market.json")
                result = subprocess.run(["bash", "-c", fake_download + script], cwd=root,
                                        env=env, capture_output=True, text=True)
                self.assertNotIn(SECRET, result.stdout + result.stderr)
                self.assertEqual(result.returncode == 0, expected is not None, result.stderr)
                self.assertEqual(output.read_text(), expected or "")
                self.assertEqual(list(root.glob("tmp.*")), [])

            run("publish=true\n")
            shutil.copy(root / "data/market.json", baseline)
            for slug in ("Heavy-Metalist/NCAM", "Heavy-Metalist/NCME", "heavy-metalist/Market_v3"):
                with self.subTest(repository=slug):
                    run("publish=false\n", repository=slug)
            run("publish=true\n", force="true")
            # A rename must not allow a redirect, missing baseline or unsafe
            # project name to bypass validation, even with a valid JSON body.
            for status in ("301", "302", "404"):
                with self.subTest(status=status):
                    run(None, force="true", status=status)
            for slug in ("Other/NCAM", "heavy-metalist", "Heavy-Metalist/../NCAM",
                         "Heavy-Metalist/NCAM?other", "Heavy-Metalist/"):
                with self.subTest(repository=slug):
                    run(None, force="true", repository=slug)
            source.write_text("invalid")
            run(None, force="true")
            source.unlink()
            run(None)
