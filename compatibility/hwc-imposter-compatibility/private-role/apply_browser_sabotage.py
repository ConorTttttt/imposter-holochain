#!/usr/bin/env python3
"""Extend only the installed HWC request allowlists for browser gameplay."""
import argparse
from pathlib import Path
import subprocess

from apply_restricted_hwc_handler import replace_once, UPSTREAM


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("upstream", type=Path)
    root = parser.parse_args().upstream
    if subprocess.check_output(["git", "-C", root, "rev-parse", "HEAD"], text=True).strip() != UPSTREAM:
        parser.error("HWC is not at the pinned upstream commit")
    paths = [
        "packages/core/src/network/websocket-service.ts",
        "packages/extension/src/offscreen/index.ts",
        "packages/extension/src/background/index.ts",
        "packages/extension/src/background/firefox-direct-executor.ts",
    ]
    changes = {p: (root / p).read_text(encoding="utf-8") for p in paths}
    if not any('case "role_delivery_v1": {' in body for body in changes.values()):
        raise RuntimeError("restricted HWC socket dispatch not found")
    background = "packages/extension/src/background/index.ts"
    branch = '''    if (zome_name === "game" && ["request_browser_sabotage", "repair_browser_sabotage", "request_browser_kill", "request_browser_medbay"].includes(fn_name)) {
      if (sender.id !== chrome.runtime.id || sender.frameId !== 0 ||
          !sender.url || new URL(sender.url).origin !== origin || context.domain !== origin ||
          !(await permissionManager.checkPermission(origin))?.granted)
        return createErrorResponse(message.id, "BROWSER_GAMEPLAY_ORIGIN_DENIED");
      try {
        const result = await getInstalledRoleRuntime().browserGameplay(
          context.id, fn_name, normalizeUint8Arrays(payload)
        );
        return createSuccessResponse(message.id, result);
      } catch {
        return createErrorResponse(message.id, "BROWSER_GAMEPLAY_UNAVAILABLE");
      }
    }

'''
    for path, body in changes.items():
        body = body.replace('"role_request_v1" | "role_delivery_v1"',
                            '"role_request_v1" | "role_delivery_v1" | "sabotage_request_v1" | "kill_request_v1"')
        body = body.replace('case "role_delivery_v1": {', 'case "role_delivery_v1":\n        case "sabotage_request_v1":\n        case "kill_request_v1": {')
        body = body.replace('["role_request_v1","role_delivery_v1"]',
                            '["role_request_v1","role_delivery_v1","sabotage_request_v1","kill_request_v1"]')
        body = body.replace('["role_request_v1", "role_delivery_v1"]',
                            '["role_request_v1", "role_delivery_v1", "sabotage_request_v1", "kill_request_v1"]')
        body = body.replace('else this.restrictedRoleAcks.deliveries++;',
                            'else if(pending.operation==="role_delivery_v1") this.restrictedRoleAcks.deliveries++;')
        if path == background:
            body = replace_once(body, '      "host_role_opening",\n',
                                '      "host_role_opening",\n      "apply_browser_sabotage",\n      "start_local_browser_sabotage",\n      "apply_browser_kill",\n      "start_local_browser_kill",\n      "scan_browser_medbay",\n      "scan_role",\n', path)
            needle = '"publish_signed_recipient_key_attestation","lookup_recipient_key","commit_roles_only"'
            body = replace_once(body, needle, needle + ',\n        "apply_browser_sabotage","start_local_browser_sabotage","repair_browser_sabotage","apply_browser_kill","start_local_browser_kill","scan_browser_medbay"', path)
            needle = '    // Build cell_id from context\n    logZome.trace'
            body = replace_once(body, needle, branch + needle, path)
        (root / path).write_text(body, encoding="utf-8")


if __name__ == "__main__":
    main()
