#!/usr/bin/env python3
"""Exercise the installed engine against real Docker services in a temporary project.

GitHub selection and registry delivery use local fixtures; Git, Compose, migrations,
HTTPS, image inspection, release activation, watermark and rollback run for real.
Never imports this module in CI's fast unit-test discovery.
"""
import importlib.util
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import tempfile
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("engine", Path(__file__).with_name("deploy.py"))
engine = importlib.util.module_from_spec(spec)
spec.loader.exec_module(engine)


def command(*args, **kwargs):
    return subprocess.run(args, check=True, text=True, timeout=600, **kwargs)


def main():
    project = "kan49-test-" + secrets.token_hex(4)
    http_port = os.environ.get("KAN49_TEST_HTTP_PORT", "18090")
    https_port = os.environ.get("KAN49_TEST_HTTPS_PORT", "18453")
    base_image = os.environ.get("KAN49_TEST_IMAGE", "messenger-api:kan47")
    images = []
    with tempfile.TemporaryDirectory(prefix="kan49-") as temporary:
        scratch = Path(temporary).resolve()
        source = scratch / "source"
        source.mkdir()
        shutil.copytree(ROOT / "deploy/dev", source / "deploy/dev", ignore=shutil.ignore_patterns("__pycache__"))
        shutil.copytree(ROOT / "apps/api/migrations", source / "apps/api/migrations")
        command("git", "init", "-b", "main", str(source), stdout=subprocess.DEVNULL)
        command("git", "-C", str(source), "config", "user.name", "KAN-49 fixture")
        command("git", "-C", str(source), "config", "user.email", "fixture@example.test")
        command("git", "-C", str(source), "add", ".")
        command("git", "-C", str(source), "commit", "-m", "Fixture A", stdout=subprocess.DEVNULL)
        first = command("git", "-C", str(source), "rev-parse", "HEAD", capture_output=True).stdout.strip()
        (source / "deploy/dev/fixture-version").write_text("B\n")
        command("git", "-C", str(source), "add", ".")
        command("git", "-C", str(source), "commit", "-m", "Fixture B", stdout=subprocess.DEVNULL)
        second = command("git", "-C", str(source), "rev-parse", "HEAD", capture_output=True).stdout.strip()
        (source / "deploy/dev/migrate.mjs").write_text("throw new Error('KAN49 injected migration failure');\n")
        command("git", "-C", str(source), "add", ".")
        command("git", "-C", str(source), "commit", "-m", "Fixture failed migration", stdout=subprocess.DEVNULL)
        failed = command("git", "-C", str(source), "rev-parse", "HEAD", capture_output=True).stdout.strip()
        local_images = {}
        digest_images = {}
        for sha in [first, second, failed]:
            image = f"{project}:{sha}"
            images.append(image)
            command("docker", "build", "--quiet", "-t", image, "-",
                    input=f"FROM {base_image}\nLABEL org.opencontainers.image.revision={sha}\n")
            image_id = command("docker", "image", "inspect", "--format", "{{.Id}}", image,
                               capture_output=True).stdout.strip()
            local_images[f"{engine.IMAGE}:{sha}"] = image
            digest_images[f"{engine.IMAGE}@{image_id}"] = image

        settings, state, base = [scratch / name for name in ("settings", "state", "base")]
        for path in [settings, state, base, scratch / "tls", scratch / "acme"]:
            path.mkdir()
        password = secrets.token_hex(24)
        command("openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                "-keyout", str(scratch / "tls/privkey.pem"), "-out", str(scratch / "tls/fullchain.pem"),
                "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost",
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        hashed = command("openssl", "passwd", "-apr1", "-stdin", input=password,
                         capture_output=True).stdout.strip()
        (settings / "mail.htpasswd").write_text(f"dev:{hashed}\n")
        (settings / "grafana-admin-password").write_text(password + "\n")
        (settings / "grafana-admin-password").chmod(0o644)
        (settings / "stack.env").write_text(
            f"API_IMAGE={base_image}\nAPI_DOMAIN=localhost\nCORS_ORIGIN=http://localhost:3000\n"
            f"POSTGRES_DB=messenger\nPOSTGRES_USER=messenger\nPOSTGRES_PASSWORD={password}\n"
            f"TLS_CERTS_DIR={scratch}/tls\nACME_WEBROOT={scratch}/acme\n"
            f"MAIL_AUTH_FILE={settings}/mail.htpasswd\nHTTP_BIND=127.0.0.1\n"
            f"GRAFANA_ADMIN_PASSWORD_FILE={settings}/grafana-admin-password\n"
            f"GRAFANA_PUBLIC_PORT=:{https_port}\n"
            f"HTTP_PORT={http_port}\nHTTPS_PORT={https_port}\n")
        (settings / "stack.env").chmod(0o600)
        original_run = engine.run

        def fixture_run(*args, **kwargs):
            args = list(args)
            if args[:2] == ["docker", "pull"]:
                return original_run("docker", "image", "inspect", local_images[args[2]], capture=True)
            if "{{json .RepoDigests}}" in args:
                image_id = original_run("docker", "image", "inspect", "--format", "{{.Id}}",
                                        local_images[args[-1]], capture=True)
                return json.dumps([f"{engine.IMAGE}@{image_id}"])
            args = [local_images.get(arg, digest_images.get(arg, arg)) for arg in args]
            if args[0] == "git" and "fetch" in args:
                args = [str(source) if arg == f"https://github.com/{engine.REPOSITORY}.git" else arg for arg in args]
            if args[0] == "curl":
                args += ["--cacert", str(scratch / "tls/fullchain.pem")]
            if "env" in kwargs:
                kwargs["env"] = dict(kwargs["env"])
                image = kwargs["env"].get("API_IMAGE")
                kwargs["env"]["API_IMAGE"] = digest_images.get(image, image)
            return original_run(*args, **kwargs)

        def stack(*args, capture=False, input=None):
            release = base / "stack"
            return original_run("docker", "compose", "--env-file", str(settings / "stack.env"),
                                "-f", str(release / "deploy/dev/compose.yml"), *args, capture=capture,
                                input=input, env={**os.environ, "API_IMAGE": local_images[f"{engine.IMAGE}:{first}"]})

        with patch.dict(os.environ, {"COMPOSE_PROJECT_NAME": project}), \
             patch.object(engine, "BASE", base), patch.object(engine, "STATE", state), \
             patch.object(engine, "SETTINGS", settings), \
             patch.object(engine, "HEALTH_URL", f"https://localhost:{https_port}/api/health"), \
             patch.object(engine, "MIGRATION_CONTAINER", project + "-migrate"), \
             patch.object(engine.os, "geteuid", return_value=0), \
             patch.object(engine, "run", side_effect=fixture_run), \
             patch.object(engine, "latest_verified", return_value=first) as selected:
            try:
                engine.deploy()
                assert json.loads((state / "current.json").read_text())["sha"] == first
                stack("exec", "-T", "postgres", "psql", "-U", "messenger", "-d", "messenger",
                      "-v", "ON_ERROR_STOP=1", "-c", "CREATE TABLE kan49_probe (value text); INSERT INTO kan49_probe VALUES ('persisted')")
                stack("exec", "-T", "redis", "redis-cli", "SET", "kan49:probe", "persisted")
                stack("exec", "-T", "mailpit", "/mailpit", "sendmail", "probe@example.test",
                      input="To: probe@example.test\nSubject: KAN49\n\npersisted\n")
                before = stack("exec", "-T", "api", "node", "-e",
                               "fetch('http://mailpit:8025/mail/api/v1/messages').then(r=>r.json()).then(j=>console.log(j.total))", capture=True)
                assert int(before) > 0
                selected.return_value = second
                with patch.object(engine, "HEALTH_URL", f"https://localhost:{https_port}/missing-health"):
                    try:
                        engine.deploy()
                    except subprocess.CalledProcessError:
                        pass
                    else:
                        raise AssertionError("Failed external health accepted")
                assert json.loads((state / "current.json").read_text())["sha"] == first
                assert json.loads((state / "attempt.json").read_text())["status"] == "failed"
                assert (state / "watermark").read_text().strip() == second
                print("PASS: failed HTTPS check is recorded without claiming a successful deployment", flush=True)
                engine.deploy()
                assert (base / "stack/deploy/dev/fixture-version").read_text() == "B\n"
                assert json.loads((state / "current.json").read_text())["sha"] == second
                print("PASS: real migrations, image change, matching configuration, HTTPS and activation", flush=True)
                print("PASS: retry after failed HTTPS converges to the same target revision", flush=True)
                selected.return_value = first
                try:
                    engine.deploy()
                except subprocess.CalledProcessError:
                    pass
                else:
                    raise AssertionError("Stale deployment accepted")
                assert json.loads((state / "current.json").read_text())["sha"] == second
                print("PASS: real Git ancestry blocks stale deployment", flush=True)
                engine.deploy(first)
                assert (settings / "deploy-paused").exists()
                assert json.loads((state / "current.json").read_text())["sha"] == first
                print("PASS: real rollback to saved image/configuration and automatic deployment pause", flush=True)
                stack("down")
                (settings / "deploy-paused").unlink()
                selected.return_value = second
                engine.deploy()
                assert stack("exec", "-T", "postgres", "psql", "-U", "messenger", "-d", "messenger",
                             "-Atc", "SELECT value FROM kan49_probe", capture=True) == "persisted"
                assert stack("exec", "-T", "redis", "redis-cli", "GET", "kan49:probe", capture=True) == "persisted"
                after = stack("exec", "-T", "api", "node", "-e",
                              "fetch('http://mailpit:8025/mail/api/v1/messages').then(r=>r.json()).then(j=>console.log(j.total))", capture=True)
                assert after == before
                assert password not in stack("logs", "--no-color", capture=True)
                print("PASS: reconciliation after complete stack stop preserves PostgreSQL, Redis and mail; password absent from logs", flush=True)
                before_image = stack("ps", "-q", "api", capture=True)
                selected.return_value = failed
                try:
                    engine.deploy()
                except subprocess.CalledProcessError:
                    pass
                else:
                    raise AssertionError("Broken migrator accepted")
                assert stack("ps", "-q", "api", capture=True) == before_image
                assert json.loads((state / "current.json").read_text())["sha"] == second
                assert json.loads((state / "attempt.json").read_text())["status"] == "failed"
                print("PASS: real migration failure preserves running API and records failed attempt", flush=True)
            finally:
                if (base / "stack").exists():
                    stack("down", "--volumes", "--remove-orphans")
                else:
                    original_run("docker", "compose", "--env-file", str(settings / "stack.env"),
                                 "-f", str(source / "deploy/dev/compose.yml"), "down", "--volumes", "--remove-orphans")
                for image in images:
                    command("docker", "image", "rm", image, stdout=subprocess.DEVNULL)


if __name__ == "__main__":
    main()
