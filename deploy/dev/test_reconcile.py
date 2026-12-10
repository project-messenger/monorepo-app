import os
from pathlib import Path
import subprocess
import tempfile
import unittest


class ReconcileTests(unittest.TestCase):
    def invoke(self, failures=0, response="DEPLOYED_SHA=" + "a" * 40, missing_key=False):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            binary = root / "bin"
            binary.mkdir()
            scratch = root / "temporary"
            scratch.mkdir()
            ssh = binary / "ssh"
            ssh.write_text('''#!/usr/bin/env python3
import os
from pathlib import Path
import stat
import sys
args = sys.argv[1:]
key = Path(args[args.index('-i') + 1])
assert stat.S_IMODE(key.stat().st_mode) == 0o600
assert key.read_text().strip() == 'fixture-not-a-real-key'
assert 'StrictHostKeyChecking=yes' in args
assert args[-4:] == ['deploy@95.182.102.76', 'sudo', '-n', '/usr/local/sbin/messenger-dev-deploy']
count_file = Path(os.environ['FIXTURE_COUNT'])
count = int(count_file.read_text()) + 1 if count_file.exists() else 1
count_file.write_text(str(count))
if count <= int(os.environ['FIXTURE_FAILURES']):
    print('Fixture SSH unavailable', file=sys.stderr)
    sys.exit(255)
print(os.environ['FIXTURE_RESPONSE'])
''')
            ssh.chmod(0o755)
            sleep = binary / "sleep"
            sleep.write_text("#!/bin/sh\nexit 0\n")
            sleep.chmod(0o755)
            output = root / "output"
            count = root / "count"
            env = {**os.environ, "PATH": str(binary) + os.pathsep + os.environ["PATH"],
                   "TMPDIR": str(scratch), "DEPLOY_KEY": "" if missing_key else "fixture-not-a-real-key",
                   "KNOWN_HOSTS": "fixture-host-key", "GITHUB_OUTPUT": str(output),
                   "FIXTURE_COUNT": str(count), "FIXTURE_FAILURES": str(failures),
                   "FIXTURE_RESPONSE": response}
            result = subprocess.run(["bash", str(Path(__file__).with_name("reconcile.sh"))],
                                    env=env, text=True, capture_output=True, timeout=10)
            self.assertEqual(list(scratch.iterdir()), [], "Temporary SSH credentials must be removed")
            self.assertNotIn("fixture-not-a-real-key", result.stdout + result.stderr)
            return result.returncode, int(count.read_text()) if count.exists() else 0, output.read_text() if output.exists() else ""

    def test_temporary_unavailability_then_success(self):
        code, count, output = self.invoke(failures=2)
        self.assertEqual((code, count, output), (0, 3, "sha=" + "a" * 40 + "\n"))

    def test_persistent_unavailability_fails_after_five_attempts(self):
        code, count, output = self.invoke(failures=10)
        self.assertNotEqual(code, 0)
        self.assertEqual((count, output), (5, ""))

    def test_no_success_claim_without_server_revision(self):
        code, count, output = self.invoke(response="not a deployment confirmation")
        self.assertNotEqual(code, 0)
        self.assertEqual((count, output), (1, ""))

    def test_missing_secret_fails_before_ssh(self):
        code, count, output = self.invoke(missing_key=True)
        self.assertNotEqual(code, 0)
        self.assertEqual((count, output), (0, ""))
