"""Library folders, named performance checkpoints, and portable project archives."""

from pathlib import Path
from urllib.parse import quote, urlencode
import unicodedata

from . import orchestron_cli as cli
from ..transfers import save_download


def performance_list_path(folder):
    return "/performances" if folder is None else "/performances?" + urlencode({"folder": folder})


def versions_path(project_id):
    return "/performances/" + quote(project_id, safe="") + "/versions"


def version_id(client, project_id, reference):
    rows = client.get(versions_path(project_id))
    for row in rows:
        if row["id"] == reference:
            return reference

    def label_key(value):
        normalized = unicodedata.normalize("NFKC", value).casefold().replace("\u200c", "").replace("\u200d", "")
        return " ".join(normalized.split())

    for row in rows:
        if label_key(row["label"]) == label_key(reference):
            return row["id"]
    raise cli.OrchestronCliError("version_not_found", f"No version named '{reference}' in this project.")


def library(args, ctx):
    client = cli.ApiClient(ctx.api_url, timeout=ctx.timeout)
    if args.project_action == "folders-list":
        result = client.get("/performances/folders")
    elif args.project_action == "folders-create":
        result = client.post("/performances/folders", {"folder": args.folder})
    elif args.project_action == "import-tree":
        result = client.upload_project(Path(args.file).expanduser(), args.folder)
    else:
        project = cli.find_by_id_or_name(client.get(performance_list_path(args.folder)), args.performance, kind="performance")
        path = Path(args.output).expanduser().resolve()
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.exists():
            raise cli.OrchestronCliError("output_exists", f"File already exists: {path}")
        result = {"performanceId": project["id"],
                  **save_download(path, lambda output: client.download_project(project["id"], output))}
    cli.print_payload(result, ctx)


def version(args, ctx):
    session = cli.load_edit_session(ctx.session_file)
    client = cli.ApiClient(ctx.api_url, timeout=ctx.timeout)
    project = session.get("performanceId")
    config = session["config"]
    action = args.version_action
    if not project and action != "save":
        raise cli.OrchestronCliError("unsaved_project", "Save the first version or commit this project first.")
    if action == "list":
        cli.print_payload(client.get(versions_path(project)), ctx)
        return

    base = config.get("versionBase") or {}
    selected = base.get("id") if base.get("performanceId") == project else None
    if action == "save":
        parent = selected
        if args.parent:
            if not project:
                raise cli.OrchestronCliError("unsaved_project", "The first checkpoint has no parent.")
            parent = version_id(client, project, args.parent)
        result = client.post("/performances/versions", {
            "name": session["name"], "description": session.get("description", ""), "config": config,
            "label": args.label, "performance_id": project, "parent_id": parent, "folder": session.get("folder", ""),
        })
        if not project:
            # The server creates the initial working copy and root with one timestamp.
            session["baseUpdatedAt"] = result["created_at"]
        session["performanceId"] = result["performance_id"]
        config["versionBase"] = {"performanceId": result["performance_id"], "id": result["id"]}
        session["dirty"] = bool(project)
    else:
        target = version_id(client, project, args.version)
        path = versions_path(project) + "/" + quote(target, safe="")
        if action == "rename":
            cli.print_payload(client.patch(path, {"label": args.label}), ctx)
            return
        if action == "branch":
            config["versionBase"] = {"performanceId": project, "id": target}
            session["dirty"] = True
            result = config["versionBase"]
        else:
            result = client.delete(path + "?" + urlencode({"mode": args.mode}), args.expected_descendants)
            # Deleting the working copy's base changes only its parent reference.
            # An intervening edit by another writer must still fail at commit.
            if result.get("previous_updated_at") and session.get("baseUpdatedAt") == result["previous_updated_at"]:
                session["baseUpdatedAt"] = result["updated_at"]
            if selected in result["removed"]:
                if result["parent"]:
                    config["versionBase"]["id"] = result["parent"]
                else:
                    config.pop("versionBase", None)
    session["updatedAt"] = cli.now_iso()
    cli.save_edit_session(ctx.session_file, session)
    cli.print_payload(result, ctx)


def register(performances, edit):
    folders = performances.add_parser("folders", help="Browse or create project folders.").add_subparsers(required=True)
    folders.add_parser("list").set_defaults(func=library, project_action="folders-list")
    create = folders.add_parser("create")
    create.add_argument("folder")
    create.set_defaults(func=library, project_action="folders-create")
    export = performances.add_parser("export-tree", help="Export the saved working copy and all versions together.")
    export.add_argument("performance")
    export.add_argument("--folder", help="Limit project lookup to this folder.")
    export.add_argument("--output", required=True)
    export.set_defaults(func=library, project_action="export-tree")
    restore = performances.add_parser("import-tree", help="Restore a project ZIP as a new project.")
    restore.add_argument("file")
    restore.add_argument("--folder", required=True, help="Destination folder. Use an empty string for Library root.")
    restore.set_defaults(func=library, project_action="import-tree")

    versions = edit.add_parser("versions", help="Manage named project checkpoints and branches.")
    actions = versions.add_subparsers(dest="version_action", required=True)
    versions.set_defaults(func=version)
    actions.add_parser("list", help="Show checkpoint IDs, names, and parent IDs.")
    save = actions.add_parser("save", help="Checkpoint the current draft.")
    save.add_argument("label")
    save.add_argument("--parent", help="Branch from this version ID or name.")
    actions.add_parser("branch", help="Select the next parent while retaining the draft.").add_argument("version")
    rename = actions.add_parser("rename")
    rename.add_argument("version")
    rename.add_argument("label")
    delete = actions.add_parser("delete")
    delete.add_argument("version")
    delete.add_argument("--mode", required=True, choices=["reroot", "subtree"])
    delete.add_argument("--expected-descendants", nargs="*", default=[], metavar="ID",
                        help="All descendant IDs from the tree you reviewed. A leaf has none.")
