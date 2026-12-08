"""Select, verify and publish one dependency remediation using trusted inputs."""
import hashlib
import json
import operator
import os
from pathlib import Path
import re
import subprocess
import sys
import tomllib
import urllib.error
import urllib.parse
import urllib.request


PROJECTS = json.loads(Path(__file__).with_name("projects.json").read_text())
SEVERITY = ("critical", "high", "medium", "low")
PACKAGE_NAME = re.compile(r"(?:@[\w.-]+/)?[\w.-]+", re.ASCII)
VERSION = re.compile(r"\d+(?:\.\d+)*")
COMPARISONS = {
    "<": operator.lt, "<=": operator.le, ">": operator.gt, ">=": operator.ge,
    "=": operator.eq, "==": operator.eq, "!=": operator.ne,
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def output(name, value):
    with open(os.environ["GITHUB_OUTPUT"], "a") as stream:
        print(f"{name}={value}", file=stream)


def summary(message):
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as stream:
        print(message, file=stream)


def command(*args, **kwargs):
    return subprocess.check_output(args, text=True, **kwargs)


def git(*args):
    return command("git", *args).strip()


def api(path, *, paginate=False, token=None, method="GET", data=None):
    options = ["--method", method, "-H", "X-GitHub-Api-Version: 2022-11-28"]
    if paginate:
        options.extend(("--paginate", "--slurp"))
    if data is not None:
        options.extend(("--input", "-"))
    token = os.environ["GH_TOKEN"] if token is None else token
    require(token, "GitHub API credential is missing")
    env = {**os.environ, "GH_TOKEN": token}
    request = json.dumps(data) if data is not None else None
    result = json.loads(command("gh", "api", *options, path, env=env, input=request))
    return [item for page in result for item in page] if paginate else result


def repo_path(suffix):
    return f"repos/{os.environ['GITHUB_REPOSITORY']}/{suffix}"


def alert_url(number):
    return f"{os.environ['GITHUB_SERVER_URL']}/{os.environ['GITHUB_REPOSITORY']}/security/dependabot/{number}"


def branch(number):
    return f"codex/dependabot-alert-{number}"


def version(value):
    if not VERSION.fullmatch(value):
        raise ValueError("The version policy requires numeric final releases")
    parts = [int(part) for part in value.split(".")]
    while len(parts) > 1 and parts[-1] == 0:
        parts.pop()
    return tuple(parts)


def affected(value, advisory_range):
    checks = []
    for alternative in advisory_range.split("||"):
        clauses = alternative.replace(",", " ").strip()
        comparisons = re.findall(r"(<=|>=|==|!=|<|>|=)\s*(\d+(?:\.\d+)*)", clauses)
        remainder = re.sub(r"(?:<=|>=|==|!=|<|>|=)\s*\d+(?:\.\d+)*", "", clauses)
        require(comparisons and not remainder.strip(), "Unsupported GitHub advisory version range")
        checks.append(all(COMPARISONS[op](version(value), version(bound)) for op, bound in comparisons))
    return any(checks)


def normalize(ecosystem, name):
    return re.sub(r"[-_.]+", "-", name).lower() if ecosystem == "pip" else name


def project_files(project):
    return tuple(str(Path(project["directory"]) / project[key]) for key in ("manifest", "lockfile"))


def npm_packages(content):
    return json.loads(content)["packages"]


def read_lock(ecosystem, content):
    """Return package versions and their registry sources from a tracked lockfile."""
    packages = {}
    if ecosystem == "npm":
        for path, entry in npm_packages(content).items():
            if not path:
                continue
            name = entry.get("name", path.rsplit("node_modules/", 1)[-1])
            packages.setdefault(name, set()).add((entry["version"], entry.get("resolved")))
    else:
        for entry in tomllib.loads(content)["package"]:
            source = entry.get("source")
            if ecosystem == "pip":
                source = source.get("registry", json.dumps(source, sort_keys=True))
            name = normalize(ecosystem, entry["name"])
            packages.setdefault(name, set()).add((entry["version"], source))
    return packages


def package_marker(context):
    ecosystem = context["project"]["ecosystem"]
    directory = context["project"]["directory"]
    return f"<!-- dependabot-package:{ecosystem}:{directory}:{context['package']} -->"


def duplicate(context, pulls):
    number = context["number"]
    project = context["project"]
    directory = project["directory"]
    managers = {"npm": ("npm_and_yarn",), "pip": ("pip", "uv"), "rust": ("cargo",)}
    native_directory = "" if directory == "." else f"{directory}/"
    native_branches = tuple(
        f"dependabot/{manager}/{native_directory}{context['package'].replace('@', '')}-"
        for manager in managers[project["ecosystem"]]
    )
    for pull in pulls:
        head = pull["head"]
        if (head.get("repo") or {}).get("full_name") != os.environ["GITHUB_REPOSITORY"]:
            continue
        body = pull.get("body") or ""
        native_update = any(re.match(re.escape(prefix) + r"\d", head["ref"]) for prefix in native_branches)
        if (head["ref"] == branch(number)
                or native_update
                or re.search(re.escape(alert_url(number)) + r"(?!\d)", body)
                or f"<!-- dependabot-alert:{number} -->" in body
                or package_marker(context) in body):
            return pull["html_url"]
        grouped = re.search(r"^\s*-?\s*dependency-name:\s*" + re.escape(context["package"]) + r"\s*$",
                            body, re.MULTILINE | re.IGNORECASE)
        if grouped and head["ref"].startswith("dependabot/"):
            files = api(repo_path(f"pulls/{int(pull['number'])}/files?per_page=100"), paginate=True)
            if set(project_files(project)) & {entry["filename"] for entry in files}:
                return pull["html_url"]
    return None


def context_for(alert):
    dependency = alert["dependency"]
    package = dependency["package"]
    ecosystem = package["ecosystem"]
    project = next((entry for entry in PROJECTS if entry["ecosystem"] == ecosystem
                    and dependency["manifest_path"] in project_files(entry)), None)
    require(project, "No configured manifest and lockfile for this alert")
    name = package["name"]
    require(PACKAGE_NAME.fullmatch(name), "Unsupported package name")
    vulnerability = alert["security_vulnerability"]
    patched = (vulnerability.get("first_patched_version") or {}).get("identifier")
    require(patched, "The advisory has no reported patched release")
    patched_release = version(patched)
    _, lockfile = project_files(project)
    locked = read_lock(ecosystem, git("show", f"HEAD:{lockfile}"))
    name = normalize(ecosystem, name)
    advisory_range = vulnerability["vulnerable_version_range"]
    versions = sorted(value for value, _ in locked.get(name, set()))
    vulnerable = [value for value in versions if affected(value, advisory_range)]
    require(vulnerable, "No affected version found in the tracked lockfile")
    require(all(version(value)[0] == patched_release[0] for value in vulnerable),
            "The first patched release requires a different major version")
    require(not affected(patched, advisory_range), "The advisory lists the patched release as affected")
    advisory = alert["security_advisory"]
    return {"number": int(alert["number"]), "package": name, "project": project,
            "advisory": advisory["ghsa_id"], "cve": advisory.get("cve_id"),
            "affected_range": advisory_range, "first_patched": patched, "locked_versions": versions}


def select():
    summary("### Open Dependabot alerts")
    alerts = api(repo_path("dependabot/alerts?state=open&per_page=100"), paginate=True,
                 token=os.environ["DEPENDABOT_TOKEN"])
    summary(f"{len(alerts)} open on the default branch. Alerts remain open until GitHub reevaluates them.")
    if not alerts:
        return
    pulls = api(repo_path("pulls?state=open&per_page=100"), paginate=True)
    alerts.sort(key=lambda alert: (SEVERITY.index(alert["security_advisory"]["severity"]), alert["number"]))
    requested = os.environ.get("REQUESTED_ALERT", "").strip()
    require(not requested or (requested.isascii() and requested.isdecimal()), "Enter a numeric alert number")
    require(not requested or any(str(alert["number"]) == requested for alert in alerts),
            "Requested alert is not open")
    selected = None
    for index, alert in enumerate(alerts):
        number = int(alert["number"])
        try:
            context = context_for(alert)
            existing = duplicate(context, pulls)
            if existing:
                status = f"[Existing PR]({existing})"
            elif selected is None and (not requested or requested == str(number)):
                selected = context
                status = f"Selected. First patched release `{context['first_patched']}`."
            else:
                status = "Deferred"
        except ValueError as exc:
            status = str(exc)
        if index < 50 or status.startswith("Selected") or requested == str(number):
            summary(f"- [Alert #{number}]({alert_url(number)}) ({alert['security_advisory']['severity']}) — {status}")
    if len(alerts) > 50:
        summary("See the repository Dependabot alert list for the full backlog.")
    if selected:
        output("alert", json.dumps(selected, separators=(",", ":")))
        output("base_sha", git("rev-parse", "HEAD"))
        output("ecosystem", selected["project"]["ecosystem"])
        output("checks", selected["project"]["checks"])


def event_context():
    data = json.loads(os.environ["ALERT"])
    require(data["project"] in PROJECTS, "Unexpected project configuration")
    return data


def verify_diff(project, *, staged=False):
    flags = ["--cached"] if staged else []
    diff = command("git", "diff", *flags, "--raw", "-z", "--no-renames", "HEAD")
    entries = diff.rstrip("\0").split("\0") if diff else []
    manifest, lockfile = project_files(project)
    changes = set()
    for header, path in zip(entries[::2], entries[1::2], strict=True):
        old_mode, new_mode, _, _, status = header.split()
        require(path in (manifest, lockfile) and status == "M"
                and old_mode == ":100644" and new_mode == "100644",
                "Patch contains a change outside the allowed regular dependency files")
        changes.add(path)
    if changes:
        require(lockfile in changes, "The lockfile must change")
        git("diff", *flags, "--check", "HEAD")
    return changes


def export():
    context = event_context()
    require(git("rev-parse", "HEAD") == os.environ["BASE_SHA"], "Codex changed the checkout revision")
    require(not git("ls-files", "--others", "--exclude-standard"), "Codex left untracked files")
    if not verify_diff(context["project"]):
        summary("No candidate patch. The selected alert remains unresolved. See the Codex step for its findings.")
        return
    patch = Path(os.environ["PATCH"])
    diff = command("git", "diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--binary", "HEAD")
    require(len(diff.encode()) <= 1_000_000, "Candidate exceeds the patch size limit")
    patch.write_text(diff)
    output("artifact", "remediation-patch-" + os.environ["GITHUB_RUN_ATTEMPT"])
    summary("Candidate patch exported for independent validation.")


def pop_path(document, path):
    parent = document
    for key in path[:-1]:
        if key not in parent:
            return None
        parent = parent[key]
    return parent.pop(path[-1], None)


def requirement_snapshot(items, target, allow_addition):
    other = []
    declarations = []
    for item in items or []:
        name = re.match(r"[\w.-]+", item, re.ASCII)
        if name and normalize("pip", name[0]) == target:
            # Preserve extras and markers. Strip only the version specifier.
            match = re.fullmatch(r"[\w.-]+(\[[\w., -]+\])?([\d.,*<>=!~\s]+)?(;.*)?", item)
            require(match, "Unsupported Python dependency declaration")
            declarations.append((match[1], match[3]))
        else:
            other.append(item)
    return other, ([] if allow_addition and declarations == [(None, None)] else declarations)


def manifest_shape(ecosystem, content, target):
    document = json.loads(content) if ecosystem == "npm" else tomllib.loads(content)
    if ecosystem == "pip":
        paths = [("project", "dependencies"), ("build-system", "requires")]
        for path in (("project", "optional-dependencies"), ("dependency-groups",)):
            parent = document
            for part in path:
                parent = parent.get(part, {})
            paths.extend((*path, key) for key, value in parent.items() if isinstance(value, list))
        for path in paths:
            items = pop_path(document, path)
            if items is not None:
                parent = document
                for part in path[:-1]:
                    parent = parent[part]
                parent[path[-1]] = requirement_snapshot(items, target, False)
        uv_config = document.get("tool", {}).get("uv", {})
        constraints = requirement_snapshot(uv_config.pop("constraint-dependencies", None), target, True)
        if constraints != ([], []):
            uv_config["constraint-dependencies"] = constraints
        if not uv_config and "uv" in document.get("tool", {}):
            document["tool"].pop("uv")
            if not document["tool"]:
                document.pop("tool")
    elif ecosystem == "npm":
        for key in ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "overrides"):
            dependencies = document.get(key, {})
            if target not in dependencies:
                continue
            require(isinstance(dependencies[target], str)
                    and re.fullmatch(r"[\d.*^~<>=| -]+", dependencies[target]), "Unsupported npm dependency declaration")
            if key == "overrides":
                dependencies.pop(target)
                if not dependencies:
                    document.pop(key)
            else:
                dependencies[target] = "<version>"
    else:
        for key in ("dependencies", "dev-dependencies", "build-dependencies"):
            dependencies = document.get(key, {})
            if target not in dependencies:
                continue
            value = dependencies[target]
            constraint = value if isinstance(value, str) else value.get("version", "")
            require(re.fullmatch(r"[\d.*,^~<>= -]+", constraint), "Unsupported Cargo dependency declaration")
            if isinstance(value, str):
                dependencies[target] = "<version>"
            else:
                value["version"] = "<version>"
    return document


def allowed_source(ecosystem, name, value, source):
    if ecosystem == "rust":
        return source == "registry+https://github.com/rust-lang/crates.io-index"
    if ecosystem == "pip":
        return source == "https://pypi.org/simple"
    url = urllib.parse.urlsplit(source or "")
    tarball = f"/{name}/-/{name.split('/')[-1]}-{value}.tgz"
    return (url.scheme == "https" and url.netloc == "registry.npmjs.org"
            and urllib.parse.unquote(url.path) == tarball and not url.query and not url.fragment)


def verify_versions(context, old, new):
    ecosystem = context["project"]["ecosystem"]
    target = context["package"]
    for name, releases in new.items():
        additions = releases - old.get(name, set())
        known_majors = {int(re.match(r"\d+", value)[0]) for value, _ in old.get(name, set())
                        if re.match(r"\d+", value)}
        for value, source in sorted(additions, key=str):
            require(allowed_source(ecosystem, name, value, source), f"Unexpected source for changed dependency {name}")
            require(not known_majors or version(value)[0] in known_majors,
                    f"Major version change for {name}")
    before = {value for value, _ in old[target]}
    after = {value for value, _ in new.get(target, set())}
    advisory_range = context["affected_range"]
    require(after and not any(affected(value, advisory_range) for value in after),
            "The target package is missing or still has a vulnerable locked version")
    patched = version(context["first_patched"])
    for value in before:
        if affected(value, advisory_range):
            previous = version(value)
            require(any(version(candidate)[0] == previous[0] and version(candidate) > previous
                        and version(candidate) >= patched for candidate in after),
                    "No compatible patched replacement for an affected locked version")
    summary(f"- Target version check passed. {target}: {', '.join(sorted(before))} → {', '.join(sorted(after))}.")


def verify_artifacts(ecosystem, original_lock, candidate_lock):
    if ecosystem == "npm":
        original_packages, candidate_packages = map(npm_packages, (original_lock, candidate_lock))
        for path in (original_packages.keys() & candidate_packages.keys()) - {""}:
            before = original_packages[path]
            after = candidate_packages[path]
            if before["version"] != after["version"]:
                require(version(before["version"])[0] == version(after["version"])[0],
                        f"Major version change in npm lockfile slot {path}")
            else:
                require((before.get("integrity"), before.get("resolved"), before.get("name"))
                        == (after.get("integrity"), after.get("resolved"), after.get("name")),
                        f"Artifact changed for the same npm release in {path}")
    if ecosystem == "pip":
        def artifacts(lock):
            for entry in tomllib.loads(lock)["package"]:
                files = [entry["sdist"]] if "sdist" in entry else []
                files.extend(entry.get("wheels", []))
                yield (normalize("pip", entry["name"]), entry["version"]), files

        original = dict(artifacts(original_lock))
        for (name, release), files in artifacts(candidate_lock):
            if (name, release) in original:
                require(files == original[name, release], f"Artifacts changed for existing release {name}@{release}")
                continue
            for item in files:
                url = urllib.parse.urlsplit(item["url"])
                filename = Path(urllib.parse.unquote(url.path)).name
                if filename.endswith(".whl"):
                    distribution, artifact_version, _ = filename.split("-", 2)
                else:
                    stem = filename.removesuffix(".tar.gz").removesuffix(".zip")
                    distribution, _, artifact_version = stem.rpartition(f"-{release}")
                    artifact_version = release if distribution and not artifact_version and stem != filename else ""
                require(url.scheme == "https" and url.netloc == "files.pythonhosted.org"
                        and not url.query and not url.fragment and normalize("pip", distribution) == name
                        and artifact_version == release,
                        f"Unexpected PyPI artifact for {name}@{release}")


def apply():
    context = event_context()
    project = context["project"]
    manifest, lockfile = project_files(project)
    require(git("rev-parse", "HEAD") == os.environ["BASE_SHA"] and not git("status", "--porcelain"),
            "Patch requires a clean checkout of the selected revision")
    patch = Path(os.environ["PATCH"])
    require(patch.is_file() and patch.stat().st_size <= 1_000_000, "Invalid candidate patch")
    digest = hashlib.sha256(patch.read_bytes()).hexdigest()
    expected = os.environ.get("EXPECTED_SHA256")
    require(not expected or digest == expected, "Candidate does not match the validated patch")
    git("apply", "--index", "--whitespace=error", str(patch.resolve()))
    changes = verify_diff(project, staged=True)
    require(changes, "Candidate patch is empty")
    if expected:
        return  # The publish runner verifies the digest and scope without running dependencies.

    ecosystem = project["ecosystem"]
    if manifest in changes:
        old_manifest = git("show", f"HEAD:{manifest}")
        require(manifest_shape(ecosystem, old_manifest, context["package"])
                == manifest_shape(ecosystem, Path(manifest).read_text(), context["package"]),
                "Manifest changes must be limited to the target package's version constraints")
    original_lock = git("show", f"HEAD:{lockfile}")
    candidate_lock = Path(lockfile).read_text()
    verify_artifacts(ecosystem, original_lock, candidate_lock)
    verify_versions(context, read_lock(ecosystem, original_lock), read_lock(ecosystem, candidate_lock))
    summary("- Patch file scope, dependency declarations and allowed major versions passed.")
    output("sha256", digest)


def scan(content, lockfile, ecosystem, directory):
    path = directory / Path(lockfile).name
    path.write_text(content)
    result = subprocess.run(["osv-scanner", "scan", "source", "--format=json", "--lockfile", str(path)],
                            text=True, stdout=subprocess.PIPE, check=False)
    require(result.returncode in (0, 1), f"OSV-Scanner failed (exit {result.returncode})")
    findings = {}
    for source in json.loads(result.stdout)["results"] or []:
        for entry in source.get("packages", []):
            package = entry["package"]
            name = normalize(ecosystem, package["name"])
            for vulnerability in entry.get("vulnerabilities", []):
                identifier = vulnerability["id"]
                findings[name, package["version"], identifier] = {identifier, *vulnerability.get("aliases", [])}
    require(result.returncode == 0 or findings, "OSV-Scanner did not return usable vulnerability data")
    return findings


def audit():
    from tempfile import TemporaryDirectory

    context = event_context()
    project = context["project"]
    _, lockfile = project_files(project)
    with TemporaryDirectory() as directory:
        before = scan(git("show", f"HEAD:{lockfile}"), lockfile, project["ecosystem"], Path(directory))
        after = scan(Path(lockfile).read_text(), lockfile, project["ecosystem"], Path(directory))
    wanted = {context["advisory"], context["cve"]} - {None}
    unresolved = [(name, identifier) for (name, _, identifier), aliases in after.items()
                  if name == context["package"] and wanted & aliases]
    introduced = after.keys() - before.keys()
    summary(f"- OSV audit of `{lockfile}`: {len(before)} baseline and {len(after)} candidate findings.")
    for name, release, identifier in sorted(after):
        status = "new" if (name, release, identifier) in introduced else "pre-existing"
        summary(f"  - Still reported ({status}): `{name}@{release}` · `{identifier}`")
    require(not unresolved, "OSV still reports the selected advisory")
    require(not introduced, "OSV reports vulnerabilities absent from the baseline")
    summary("- Dependency audit passed.")


def check_model():
    model = os.environ["CODEX_MODEL"]
    url = f"https://api.openai.com/v1/models/{urllib.parse.quote(model, safe='')}"
    key = os.environ["OPENAI_API_KEY"]
    require(key, "OPENAI_API_KEY is required")
    request = urllib.request.Request(url, headers={"Authorization": f"Bearer {key}"})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            require(json.load(response)["id"] == model, "Unexpected response from OpenAI Models API")
    except urllib.error.HTTPError as exc:
        raise ValueError(f"OpenAI Models API could not verify access to {model} (HTTP {exc.code})") from None
    summary(f"OpenAI Models API verified access to `{model}`. Codex requests low reasoning effort.")


def launch():
    # sudo/setpriv dropped supplementary groups and prevented privilege escalation.
    # Exec with an allowlist so no Actions token or command file reaches Codex.
    home, codex_home, model = sys.argv[2:]
    env = {
        "HOME": home,
        "PATH": os.environ["REMEDIATION_PATH"],
        "CODEX_HOME": codex_home,
        "CODEX_API_KEY": os.environ["CODEX_API_KEY"],
        "CI": "true",
        "UV_PYTHON": "3.13",
        "UV_CACHE_DIR": f"{codex_home}/uv",
        "NPM_CONFIG_CACHE": f"{codex_home}/npm",
        "CARGO_HOME": f"{codex_home}/cargo",
    }
    args = [
        "codex", "--ask-for-approval", "never", "exec", "--ephemeral", "--ignore-user-config",
        "--ignore-rules", "--disable", "hooks", "--sandbox", "workspace-write", "--model", model,
        "-c", 'model_reasoning_effort="low"', "-c", "sandbox_workspace_write.network_access=true",
        "-c", 'shell_environment_policy.exclude=["*TOKEN*", "*KEY*", "*SECRET*"]', "-",
    ]
    os.execvpe("codex", args, env)


def publish():
    context = event_context()
    number = context["number"]
    base = os.environ["BASE_BRANCH"]
    base_sha = os.environ["BASE_SHA"]
    head = branch(number)
    current = api(repo_path(f"dependabot/alerts/{number}"), token=os.environ["DEPENDABOT_TOKEN"])
    if current["state"] != "open":
        summary(f"[Alert #{number}]({alert_url(number)}) is no longer open.")
        return
    pulls = api(repo_path("pulls?state=open&per_page=100"), paginate=True)
    if existing := duplicate(context, pulls):
        summary(f"[A remediation PR already exists]({existing}).")
        return
    base_ref = urllib.parse.quote(base, safe="/")
    require(api(repo_path(f"git/ref/heads/{base_ref}"))["object"]["sha"] == base_sha,
            "Default branch advanced after selection. Rerun against the new revision.")

    # Create a branch with an empty lease. If PR creation previously failed,
    # reuse an orphaned branch only when its parent and validated tree match.
    reference = f"refs/heads/{head}"
    remote = f"{os.environ['GITHUB_SERVER_URL']}/{os.environ['GITHUB_REPOSITORY']}.git"
    credentials = ["-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential"]
    pending = git(*credentials, "ls-remote", remote, reference)
    if pending:
        existing_commit = api(repo_path(f"git/commits/{pending.split()[0]}"))
        require(existing_commit["tree"]["sha"] == git("write-tree")
                and [parent["sha"] for parent in existing_commit["parents"]] == [base_sha],
                "An existing remediation branch has a different base or patch and needs review")
    else:
        git("-c", "user.name=github-actions[bot]",
            "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
            "commit", "-m", f"Fix Dependabot alert #{number}")
        git(*credentials, "push", f"--force-with-lease={reference}:", remote, f"HEAD:{reference}")

    body = (
        f"Proposes a patch or minor update for [Dependabot alert #{number}]({alert_url(number)}) "
        f"({context['advisory']}). The dependency file, version, OSV audit and project checks passed.\n\n"
        f"[Workflow validation summary]({os.environ['GITHUB_SERVER_URL']}/{os.environ['GITHUB_REPOSITORY']}"
        f"/actions/runs/{os.environ['GITHUB_RUN_ID']})\n\n<!-- dependabot-alert:{number} -->\n{package_marker(context)}"
    )
    pull = api(repo_path("pulls"), method="POST", data={
        "title": f"Fix Dependabot alert #{number}: {context['package']}",
        "head": head,
        "base": base,
        "body": body,
        "draft": True,
    })
    summary(f"Opened [PR #{pull['number']}]({pull['html_url']}) for [alert #{number}]({alert_url(number)}).")
    if os.environ["USING_WORKFLOW_TOKEN"] == "true":
        summary("Approve the pull request workflow runs on the PR page to start normal CI.")


if __name__ == "__main__":
    try:
        actions = {"select": select, "check-model": check_model, "export": export,
                   "apply": apply, "audit": audit, "publish": publish, "launch": launch}
        actions[sys.argv[1]]()
    except (ValueError, subprocess.CalledProcessError, OSError) as exc:
        summary(f"Stopped. {exc}")
        sys.exit(str(exc))
