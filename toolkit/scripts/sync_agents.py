#!/usr/bin/env python3
"""Generate tool-specific agent files from the neutral agents/*.md sources.

Usage:
    python scripts/sync_agents.py            # agents only
    python scripts/sync_agents.py --skills   # also copy skills/ into .claude/skills and .github/skills

Neutral frontmatter keys: name, description, tools, tier, claude_model, targets.
Neutral tool names: read, search, edit, execute, agent.
"""
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

CLAUDE_TOOLS = {
    "read": ["Read"],
    "search": ["Grep", "Glob"],
    "edit": ["Edit", "Write"],
    "execute": ["Bash"],
    # Claude Code subagents cannot spawn subagents, so "agent" has no mapping there.
    "agent": [],
}
COPILOT_TOOLS = {"read": "read", "search": "search", "edit": "edit", "execute": "execute", "agent": "agent"}


def parse(path: Path):
    text = path.read_text(encoding="utf-8")
    match = re.match(r"^---\n(.*?)\n---\n(.*)$", text, re.S)
    if not match:
        raise ValueError(f"{path}: missing frontmatter")
    meta = {}
    for line in match.group(1).splitlines():
        key, _, value = line.partition(":")
        value = value.strip()
        if value.startswith("[") and value.endswith("]"):
            value = [v.strip() for v in value[1:-1].split(",") if v.strip()]
        meta[key.strip()] = value
    for required in ("name", "description", "tools", "targets"):
        if required not in meta:
            raise ValueError(f"{path}: missing '{required}'")
    if meta["name"] != path.stem:
        raise ValueError(f"{path}: name '{meta['name']}' must match file name")
    return meta, match.group(2).lstrip("\n")


def yaml_str(value: str) -> str:
    return '"' + value.replace('\\', '\\\\').replace('"', '\\"') + '"'


def write_claude(meta, body):
    tools = []
    for tool in meta["tools"]:
        tools.extend(CLAUDE_TOOLS[tool])
    out = ROOT / ".claude" / "agents" / f"{meta['name']}.md"
    out.parent.mkdir(parents=True, exist_ok=True)
    lines = ["---", f"name: {meta['name']}", f"description: {yaml_str(meta['description'])}",
             f"tools: {', '.join(tools)}"]
    if meta.get("claude_model"):
        lines.append(f"model: {meta['claude_model']}")
    lines += ["---", "", "<!-- Generated from agents/%s.md by scripts/sync_agents.py. Edit the source. -->" % meta["name"], "", body]
    out.write_text("\n".join(lines), encoding="utf-8")
    return out


def write_copilot(meta, body):
    tools = ", ".join(f"'{COPILOT_TOOLS[t]}'" for t in meta["tools"])
    out = ROOT / ".github" / "agents" / f"{meta['name']}.agent.md"
    out.parent.mkdir(parents=True, exist_ok=True)
    lines = ["---", f"name: {meta['name']}", f"description: {yaml_str(meta['description'])}",
             f"tools: [{tools}]", "---", "",
             "<!-- Generated from agents/%s.md by scripts/sync_agents.py. Edit the source. -->" % meta["name"], "", body]
    out.write_text("\n".join(lines), encoding="utf-8")
    return out


def copy_skills():
    src = ROOT / "skills"
    for target in (ROOT / ".claude" / "skills", ROOT / ".github" / "skills"):
        if target.exists():
            shutil.rmtree(target)
        shutil.copytree(src, target)
        print(f"skills -> {target.relative_to(ROOT)}")


def main():
    for path in sorted((ROOT / "agents").glob("*.md")):
        meta, body = parse(path)
        if "claude" in meta["targets"]:
            print("claude  ->", write_claude(meta, body).relative_to(ROOT))
        if "copilot" in meta["targets"]:
            print("copilot ->", write_copilot(meta, body).relative_to(ROOT))
    if "--skills" in sys.argv:
        copy_skills()


if __name__ == "__main__":
    main()
