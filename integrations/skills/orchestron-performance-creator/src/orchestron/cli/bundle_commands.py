"""Plan native imports using a single-use backend upload. No library writes during planning."""

import argparse
from pathlib import Path
from uuid import uuid4
import unicodedata

from . import orchestron_cli as cli
from .project_commands import performance_list_path


def register(commands):
    parser = commands.add_parser("import", help="Import a native instrument or performance atomically.")
    parser.add_argument("file", help="Native JSON or ZIP file. Use import-tree for project history.")
    parser.add_argument("--on-conflict", choices=["prompt", "overwrite", "skip", "rename", "fail"], default="prompt")
    parser.add_argument("--include-performance", action=argparse.BooleanOptionalAction, default=True)
    parser.add_argument("--include-patches", action=argparse.BooleanOptionalAction, default=True)
    parser.add_argument("--folder", help="Destination folder. Use an empty string for the library root.")
    parser.add_argument("--performance-id", help="Exact destination project ID for overwrite or skip.")
    parser.add_argument("--patch-target", action="append", default=[], metavar="SOURCE_ID=DESTINATION_ID",
                        help="Select an exact destination for overwrite or reuse. Repeat for multiple sources.")
    parser.add_argument("--dry-run", action="store_true", help="Check decisions and discard the upload.")
    parser.set_defaults(func=command)


def _select(rows, kind, name, identity=None, *, rename=False):
    if identity is not None:
        for item in rows:
            if item["id"] == identity:
                return item
        raise cli.OrchestronCliError(f"{kind}_not_found", f"Destination {kind} ID '{identity}' was not found.")
    matches = [row for row in rows if cli.normalize_name_key(row["name"]) == cli.normalize_name_key(name)]
    if len(matches) > 1 and not rename:
        option = "--folder or --performance-id" if kind == "performance" else "--patch-target"
        raise cli.OrchestronCliError(f"{kind}_ambiguous", f"Multiple matches for {name!r}. Specify {option}.",
                                     data={"matches": [{"id": m["id"], "folder": m.get("folder")} for m in matches]})
    return matches[0] if matches else None


def _revision(row):
    if not row.get("updated_at"):
        raise cli.OrchestronCliError("missing_revision", "The destination does not provide revisions.")
    return {"expected_updated_at": row["updated_at"]}


def _targets(args):
    targets = {}
    for raw in args.patch_target:
        source, separator, destination = raw.partition("=")
        if not separator or not source or not destination or source in targets:
            raise cli.OrchestronCliError("invalid_target", "Supply each SOURCE_ID=DESTINATION_ID once.")
        targets[source] = destination
    if (args.performance_id or targets and args.include_patches) and args.on_conflict not in ("overwrite", "skip"):
        raise cli.OrchestronCliError("invalid_target", "Choose overwrite or skip for explicit destinations.")
    return targets


def plan_import(client, preview, args):
    targets = _targets(args)
    definitions = cli.extract_patch_definitions(preview)
    has_performance = args.include_performance and cli.is_performance_export(preview)
    if not has_performance and (args.performance_id or not definitions or not args.include_patches):
        raise cli.OrchestronCliError("invalid_import_selection", "The selected bundle has no matching data.")
    plan = {"patches": [], "reusedPatches": [], "requireResolved": True}
    summary = {"patches": [], "performance": None}
    patches = client.get("/patches")
    names = {cli.normalize_name_key(row["name"]) for row in patches}
    definitions_by_id = {d["sourcePatchId"]: d for d in definitions}
    mapping = {}
    reserved = set()
    if args.include_patches:
        for source, definition in definitions_by_id.items():
            name = cli.exported_patch_name(definition)
            existing = _select(patches, "patch", name, targets.pop(source, None), rename=args.on_conflict == "rename")
            action, target_name = cli.conflict_action(kind="patch", name=name, existing=existing,
                                                      on_conflict=args.on_conflict, taken=names)
            if action == "create" and cli.normalize_name_key(target_name) in names:
                if args.on_conflict != "rename":
                    raise cli.OrchestronCliError("patch_conflict", f"Duplicate destination name '{target_name}'.")
                target_name = cli.suggest_unique_name(name, names)
            identity = str(uuid4()) if action == "create" else existing["id"]
            if identity in reserved:
                raise cli.OrchestronCliError("patch_conflict", "Two incoming definitions target the same instrument.")
            reserved.add(identity)
            mapping[source] = identity
            ref = {"id": identity, "sourcePatchId": source}
            if action != "create":
                ref.update(_revision(existing))
            if action == "skip":
                plan["reusedPatches"].append(ref)
            else:
                names.add(cli.normalize_name_key(target_name))
                plan["patches"].append({**ref, "type": action, "name": target_name})
            summary["patches"].append({"sourcePatchId": source, "action": action, "patchId": identity,
                                       "name": target_name or existing["name"]})

    if has_performance:
        folder = unicodedata.normalize("NFC", args.folder) if args.folder is not None else None
        if folder and folder not in client.get("/performances/folders"):
            raise cli.OrchestronCliError("folder_not_found", f"Missing project folder {folder!r}.",
                                        retry=["Create it with performances folders create first."])
        rows = client.get(performance_list_path(folder))
        name = cli.exported_performance_name(preview)
        existing = _select(rows, "performance", name, args.performance_id, rename=args.on_conflict == "rename")
        action, target_name = cli.conflict_action(kind="performance", name=name, existing=existing,
                                                  on_conflict=args.on_conflict,
                                                  taken={cli.normalize_name_key(row["name"]) for row in rows})
        if action == "skip":
            summary["performance"] = {"action": "skip", "existingPerformanceId": existing["id"]}
        else:
            performance = preview["performance"]
            active = performance["config"].get("instruments", [])
            by_id = {item["id"]: item for item in patches}
            for binding in [*active, *preview.get("historyBindings", [])]:
                source = binding.get("patchId")
                if source in mapping:
                    continue
                label = definitions_by_id.get(source, {}).get("name") or binding.get("patchName")
                explicit = targets.pop(source, None)
                match = by_id.get(source) if not explicit else None
                if match is None and (label or explicit):
                    match = _select(patches, "patch", label or "", explicit)
                if not source or not match or match.get("is_template"):
                    raise cli.OrchestronCliError("unresolved_patch", f"Missing instrument '{label or source}'.",
                                                 retry=["Include the definitions or supply --patch-target."])
                mapping[source] = match["id"]
                plan["reusedPatches"].append({"id": match["id"], "sourcePatchId": source, **_revision(match)})
            if folder is None:
                folder = existing.get("folder", "") if existing and action == "update" else ""
            operation = {"type": action, "payload": {
                "name": target_name, "description": performance.get("description") or "", "folder": folder,
                "patchIds": [mapping[b["patchId"]] for b in active],
            }}
            if action == "update":
                operation.update(performanceId=existing["id"], **_revision(existing))
            plan["performance"] = operation
            summary["performance"] = {"action": action, "name": target_name, "folder": folder,
                                       "performanceId": operation.get("performanceId")}
    if targets:
        raise cli.OrchestronCliError("invalid_target", f"Unused patch targets: {', '.join(targets)}.")
    return plan, summary


def command(args, ctx):
    path = Path(args.file).expanduser()
    if not path.is_file():
        raise cli.OrchestronCliError("bundle_missing", f"Import bundle does not exist: {path}")
    client = cli.ApiClient(ctx.api_url, timeout=ctx.timeout)
    staged = client.stage_bundle(path)
    token = staged["token"]
    consumed = False
    try:
        if staged.get("revisionedPlan") != 1:
            raise cli.OrchestronCliError("backend_capability_missing", "Update the backend for revision-checked imports.")
        plan, summary = plan_import(client, staged.get("preview"), args)
        if not args.dry_run and (plan["patches"] or plan.get("performance")):
            result = client.commit_bundle(token, plan)
            consumed = True
            if result.get("performance"):
                summary["performance"]["performanceId"] = result["performance"]["id"]
        summary.update(stateChanged=consumed, dryRun=args.dry_run)
    finally:
        if not consumed:
            try:
                client.discard_bundle(token)
            except cli.OrchestronCliError:
                # The server expires orphaned tokens. Preserve the primary failure.
                if "summary" in locals():
                    summary["discardPending"] = True
    cli.print_payload(summary, ctx)
