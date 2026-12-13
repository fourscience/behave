# Agent toolkit

Small, stack-agnostic Agent Skills, five agents and five flows. Distilled from what worked in software history and from the current agent frameworks (Pocock's skills, ponytail, superpowers, Elephant-Goldfish, research-plan-implement, Ralph).

- **Why and how:** `PROJECT.md`
- **Daily rules for agents:** `AGENTS.md`
- **Your role's way in:** `roles/`

## Install
1. Copy this folder into your repo (or keep it as a shared repo and copy `skills/`, `agents/`, `AGENTS.md`, `CLAUDE.md`).
2. Run `python scripts/sync_agents.py --skills`. This generates the Claude Code and Copilot agent files and copies the skills to `.claude/skills/` and `.github/skills/`.
3. Fill in the "Project commands" section of `AGENTS.md`.

## Start here
- Got an idea? Run `grill`.
- Small change? Run `flow-lite`.
- Something broken? Run `flow-bug`.
- Long session? Run `handoff` and start fresh.
- Before anything is "done": run `goldfish-review`.
