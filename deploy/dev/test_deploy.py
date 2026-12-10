import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("deploy", Path(__file__).with_name("deploy.py"))
deploy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy)
SHA = "a" * 40
OTHER = "b" * 40


def ci_run(sha=SHA, number=10, **changes):
    return {"head_sha": sha, "run_number": number, "head_branch": "main", "event": "push",
            "conclusion": "success", "head_repository": {"full_name": deploy.REPOSITORY}, **changes}


class SelectionTests(unittest.TestCase):
    def test_old_rerun_cannot_replace_newer_success(self):
        self.assertEqual(deploy.latest_verified(lambda _: {"workflow_runs": [
            ci_run(OTHER, 2), ci_run(SHA, 10), ci_run(OTHER, 11, event="pull_request"),
            ci_run(OTHER, 12, conclusion="failure"),
            ci_run(OTHER, 13, head_repository={"full_name": "fork/repo"}),
        ]}), SHA)

    def test_empty_and_malformed_revisions_are_rejected(self):
        for runs in [[], [ci_run("main; command")]]:
            with self.assertRaises(RuntimeError):
                deploy.latest_verified(lambda _: {"workflow_runs": runs})

    def test_pagination(self):
        batches = iter([[ci_run(OTHER, 2)] * 100, [ci_run(SHA, 10)]])
        self.assertEqual(deploy.latest_verified(lambda _: {"workflow_runs": next(batches)}), SHA)


class HostTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        base = Path(self.temp.name)
        self.base, self.state, self.settings = [base / name for name in ("base", "state", "settings")]
        for path in [self.base, self.state, self.settings]:
            path.mkdir()
        self.release = self.base / "releases" / SHA
        self.release.mkdir(parents=True)
        (self.base / "repository.git").mkdir()
        (self.settings / "stack.env").write_text("POSTGRES_PASSWORD=fixture-secret\nAPI_IMAGE=previous\n")
        for name, value in [("BASE", self.base), ("STATE", self.state), ("SETTINGS", self.settings)]:
            patcher = patch.object(deploy, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.commands = []

    def fake_run(self, *args, **kwargs):
        self.commands.append(args)
        if "{{index .Config.Labels \"org.opencontainers.image.revision\"}}" in args:
            return SHA
        if "{{json .RepoDigests}}" in args:
            return json.dumps([deploy.IMAGE + "@sha256:" + "c" * 64])
        return ""

    def test_success_records_digest_and_preserves_secrets_and_legacy_checkout(self):
        (self.base / "stack").mkdir()
        with patch.object(deploy.os, "geteuid", return_value=0), \
             patch.object(deploy, "latest_verified", return_value=SHA), \
             patch.object(deploy, "run", side_effect=self.fake_run), \
             patch.object(deploy, "apply") as apply:
            deploy.deploy()
        self.assertTrue((self.base / "stack-kan48").is_dir())
        self.assertEqual((self.base / "stack").resolve(), self.release.resolve())
        metadata = json.loads((self.state / "current.json").read_text())
        self.assertIn("@sha256:", metadata["image"])
        self.assertIn("POSTGRES_PASSWORD=fixture-secret", (self.settings / "stack.env").read_text())
        apply.assert_called_once_with(self.release, metadata["image"])

    def test_failed_migration_keeps_current_and_blocks_older_deployment(self):
        (self.state / "current.json").write_text('{"sha":"previous"}')
        with patch.object(deploy.os, "geteuid", return_value=0), \
             patch.object(deploy, "latest_verified", return_value=SHA), \
             patch.object(deploy, "run", side_effect=self.fake_run), \
             patch.object(deploy, "apply", side_effect=RuntimeError("migration")):
            with self.assertRaises(RuntimeError):
                deploy.deploy()
        self.assertEqual(json.loads((self.state / "attempt.json").read_text())["status"], "failed")
        self.assertEqual(json.loads((self.state / "current.json").read_text())["sha"], "previous")
        self.assertEqual((self.state / "watermark").read_text().strip(), SHA)

    def test_older_revision_rejected_before_pull(self):
        (self.state / "watermark").write_text(OTHER)

        def commands(*args, **kwargs):
            if OTHER in args:
                raise subprocess.CalledProcessError(1, args)
            return self.fake_run(*args, **kwargs)

        with patch.object(deploy.os, "geteuid", return_value=0), \
             patch.object(deploy, "latest_verified", return_value=SHA), \
             patch.object(deploy, "run", side_effect=commands), patch.object(deploy, "apply") as apply:
            with self.assertRaises(subprocess.CalledProcessError):
                deploy.deploy()
        apply.assert_not_called()
        self.assertFalse(any("pull" in command for command in self.commands))

    def test_paused_deploy_does_not_contact_services(self):
        (self.settings / "deploy-paused").touch()
        with patch.object(deploy.os, "geteuid", return_value=0), patch.object(deploy, "run") as run:
            with self.assertRaises(RuntimeError):
                deploy.deploy()
        run.assert_not_called()

    def test_concurrent_requests_hold_host_lock_through_activation(self):
        active = 0
        maximum = 0

        def apply(*args):
            nonlocal active, maximum
            active += 1
            maximum = max(maximum, active)
            time.sleep(0.05)
            active -= 1

        with patch.object(deploy.os, "geteuid", return_value=0), \
             patch.object(deploy, "latest_verified", return_value=SHA), \
             patch.object(deploy, "run", side_effect=self.fake_run), \
             patch.object(deploy, "apply", side_effect=apply) as applied:
            with ThreadPoolExecutor(max_workers=2) as pool:
                list(pool.map(lambda _: deploy.deploy(), range(2)))
        self.assertEqual(maximum, 1)
        self.assertEqual(applied.call_count, 2)

    def test_migration_failure_never_starts_new_api(self):
        calls = []

        def compose(*args):
            calls.append(args)
            if "migrate" in args:
                raise RuntimeError("migration failed")

        with patch.object(deploy, "compose", side_effect=compose):
            with self.assertRaises(RuntimeError):
                deploy.apply(self.release, "image")
        self.assertFalse(any(call[-1] == "180" for call in calls))

    def test_external_health_and_running_image_are_verified(self):
        def commands(*args, **kwargs):
            if args[0] == "curl":
                return '{"status":"ok"}'
            if "{{.Image}}" in args or "{{.Id}}" in args:
                return "sha256:expected"
            return "container"

        with patch.object(deploy, "compose"), patch.object(deploy, "run", side_effect=commands):
            deploy.apply(self.release, "image")
        for result in ['{"status":"failed"}', '{"status":"ok"}']:
            def failing(*args, **kwargs):
                if args[0] == "curl":
                    return result
                return "wrong" if "{{.Image}}" in args else "expected"
            with patch.object(deploy, "compose"), patch.object(deploy, "run", side_effect=failing):
                with self.assertRaises(RuntimeError):
                    deploy.apply(self.release, "image")

    def test_rollback_pauses_reconciliation_and_uses_saved_digest(self):
        image = deploy.IMAGE + "@sha256:" + "c" * 64
        deploy.atomic_json(self.state / f"{SHA}.json", {"image": image})
        with patch.object(deploy.os, "geteuid", return_value=0), patch.object(deploy, "apply") as apply:
            deploy.deploy(SHA)
        self.assertTrue((self.settings / "deploy-paused").exists())
        apply.assert_called_once_with(self.release, image)


if __name__ == "__main__":
    unittest.main()
