#!/usr/bin/env python3
"""Trusted host entry point; install outside the checkout, owned by root."""
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile
import urllib.request

REPOSITORY = "project-messenger/monorepo-app"
IMAGE = "ghcr.io/project-messenger/monorepo-app-api"
BASE = Path("/opt/messenger-dev")
STATE = Path("/var/lib/messenger-dev")
SETTINGS = Path("/etc/messenger-dev")
HEALTH_URL = "https://95.182.102.76/api/health"
MIGRATION_CONTAINER = "messenger-dev-migrate"


def latest_verified(request_json):
    # run_number follows push order; a rerun of an old commit keeps its number.
    runs = []
    for page in range(1, 12):
        batch = request_json(
            f"https://api.github.com/repos/{REPOSITORY}/actions/workflows/ci.yml/runs"
            f"?branch=main&event=push&status=success&per_page=100&page={page}"
        )["workflow_runs"]
        runs.extend(batch)
        # GitHub limits filtered searches to 1000 results; newest runs come first.
        if len(batch) < 100 or page == 10:
            break
    runs = [r for r in runs if r["head_repository"]["full_name"] == REPOSITORY
            and r["head_branch"] == "main" and r["event"] == "push"
            and r["conclusion"] == "success"]
    if not runs:
        raise RuntimeError("No successful main CI run")
    sha = max(runs, key=lambda r: r["run_number"])["head_sha"]
    if not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise RuntimeError("Invalid CI revision")
    return sha


def request_json(url):
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "messenger-dev"}
    if os.environ.get("GH_TOKEN"):
        headers["Authorization"] = "Bearer " + os.environ["GH_TOKEN"]
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as response:
        return json.load(response)


def run(*args, capture=False, **kwargs):
    result = subprocess.run(args, check=True, text=True,
                            stdout=subprocess.PIPE if capture else None, timeout=600, **kwargs)
    return result.stdout.strip() if capture else None


def compose(release, image, *args):
    # This process is started by env -i; no caller's Compose variables survive sudo.
    run("docker", "compose", "--env-file", str(SETTINGS / "stack.env"),
        "-f", str(release / "deploy/dev/compose.yml"), *args,
        env={**os.environ, "API_IMAGE": image})


def apply(release, image):
    compose(release, image, "config", "--quiet")
    compose(release, image, "up", "-d", "--wait", "--wait-timeout", "180", "postgres", "redis")
    # A disconnected/timed-out Docker client may leave its container running.
    # A fixed name prevents a later attempt from starting a second migrator.
    compose(release, image, "run", "--rm", "--name", MIGRATION_CONTAINER, "migrate")
    compose(release, image, "up", "-d", "--wait", "--wait-timeout", "180")
    # Mounted templates can change without changing Compose container definitions.
    compose(release, image, "exec", "-T", "nginx", "nginx", "-t")
    compose(release, image, "exec", "-T", "nginx", "nginx", "-s", "reload")
    health = run("curl", "--fail", "--silent", "--show-error", "--max-time", "15",
                 "--retry", "5", "--retry-delay", "3", "--retry-all-errors",
                 HEALTH_URL, capture=True)
    if json.loads(health) != {"status": "ok"}:
        raise RuntimeError("External API health failed")
    container = run("docker", "compose", "--env-file", str(SETTINGS / "stack.env"),
                    "-f", str(release / "deploy/dev/compose.yml"), "ps", "-q", "api",
                    capture=True, env={**os.environ, "API_IMAGE": image})
    actual = run("docker", "inspect", "--format", "{{.Image}}", container, capture=True)
    expected = run("docker", "image", "inspect", "--format", "{{.Id}}", image, capture=True)
    if actual != expected:
        raise RuntimeError("Running API image does not match target")


def atomic_json(path, value):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value) + "\n")
    temporary.replace(path)


def activate(release, image):
    # Preserve the KAN-48 checkout for diagnostics on the first transition.
    stack = BASE / "stack"
    if stack.is_dir() and not stack.is_symlink():
        stack.rename(BASE / "stack-kan48")
    link = BASE / "stack.next"
    link.unlink(missing_ok=True)
    link.symlink_to(release)
    link.replace(stack)
    # Keep manual Compose commands and the existing Certbot hook on this image.
    env_file = SETTINGS / "stack.env"
    lines = [line for line in env_file.read_text().splitlines() if not line.startswith("API_IMAGE=")]
    temporary = SETTINGS / "stack.env.next"
    temporary.write_text("\n".join(lines) + f"\nAPI_IMAGE={image}\n")
    temporary.chmod(0o600)
    temporary.replace(env_file)


def deploy(rollback=None):
    if os.geteuid() != 0:
        raise RuntimeError("Run the installed command with sudo")
    STATE.mkdir(parents=True, exist_ok=True)
    with (STATE / "deploy.lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if not rollback and (SETTINGS / "deploy-paused").exists():
            raise RuntimeError("Automatic deployment paused by administrator")
        if rollback:
            if not re.fullmatch(r"[0-9a-f]{40}", rollback):
                raise RuntimeError("Invalid rollback revision")
            metadata = json.loads((STATE / f"{rollback}.json").read_text())
            # Reconciliation must not immediately undo an intentional rollback.
            (SETTINGS / "deploy-paused").touch(mode=0o600)
            sha, image = rollback, metadata["image"]
        else:
            sha = latest_verified(request_json)
            mirror = BASE / "repository.git"
            if not mirror.exists():
                run("git", "init", "--bare", str(mirror))
            run("git", "--git-dir", str(mirror), "fetch", "--no-tags",
                f"https://github.com/{REPOSITORY}.git", "+refs/heads/main:refs/heads/main")
            run("git", "--git-dir", str(mirror), "merge-base", "--is-ancestor", sha, "main")
            # Keep the highest attempted version even if health/migrations fail.
            watermark = STATE / "watermark"
            if watermark.exists():
                run("git", "--git-dir", str(mirror), "merge-base", "--is-ancestor",
                    watermark.read_text().strip(), sha)
            tag = f"{IMAGE}:{sha}"
            run("docker", "pull", tag)
            revision = run("docker", "image", "inspect", "--format",
                           '{{index .Config.Labels "org.opencontainers.image.revision"}}', tag, capture=True)
            if revision != sha:
                raise RuntimeError("Image revision label does not match CI")
            digests = json.loads(run("docker", "image", "inspect", "--format", "{{json .RepoDigests}}",
                                     tag, capture=True))
            image = next(d for d in digests if d.startswith(IMAGE + "@sha256:"))
            releases = BASE / "releases"
            releases.mkdir(exist_ok=True)
            release = releases / sha
            if not release.exists():
                with tempfile.TemporaryDirectory(dir=releases) as directory:
                    archive = Path(directory) / "source.tar"
                    run("git", "--git-dir", str(mirror), "archive", "--format=tar",
                        f"--output={archive}", sha, "deploy/dev", "apps/api/migrations")
                    source = Path(directory) / "source"
                    source.mkdir()
                    with tarfile.open(archive) as tar:
                        tar.extractall(source, filter="data")
                    source.rename(release)
            watermark.write_text(sha + "\n")
        release = BASE / "releases" / sha
        atomic_json(STATE / "attempt.json", {"sha": sha, "image": image, "status": "running"})
        try:
            apply(release, image)
            activate(release, image)
        except Exception:
            atomic_json(STATE / "attempt.json", {"sha": sha, "image": image, "status": "failed"})
            raise
        metadata = {"sha": sha, "image": image, "status": "healthy"}
        atomic_json(STATE / f"{sha}.json", metadata)
        atomic_json(STATE / "current.json", metadata)
        atomic_json(STATE / "attempt.json", metadata)
        print(f"DEPLOYED_SHA={sha}", flush=True)


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["select"]:
            print(latest_verified(request_json))
        elif sys.argv[1:] == ["deploy"]:
            deploy()
        elif len(sys.argv) == 3 and sys.argv[1] == "rollback":
            deploy(sys.argv[2])
        else:
            raise RuntimeError("Use select, deploy or rollback SHA")
    except Exception as error:
        # Never print subprocess environment, credentials, or remote response bodies.
        print(f"Deployment failed ({type(error).__name__}); inspect step output and attempt.json", file=sys.stderr)
        sys.exit(1)
