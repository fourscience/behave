---
name: write-skill
description: Author or revise an Agent Skill (SKILL.md) and test that it triggers correctly and does its job. Use when creating a new skill, when a skill misfires or never fires, or after a retro proposes a skill edit.
---
# write-skill

Lineage: the agentskills.io specification, Matt Pocock's write-a-skill, obra/superpowers writing-skills.

## Steps
1. One job per skill. Verb-object kebab-case name that matches the folder.
2. Description: what it does and exactly when to use it (trigger phrases), and when not to. Max 1024 characters.
3. Body: Lineage, Steps, Output, Done when, Guards against. Under 150 lines; extra detail goes in `references/`.
4. Write 10 prompts that should trigger it and 10 near-misses that should not. Test on a fresh agent.
5. Run it on 3 real tasks and have a goldfish judge the result.

## Output
`skills/<name>/SKILL.md` and `skills/<name>/evals.md`.

## Done when
At least 9 of 10 triggers fire, at most 1 near-miss fires, and the 3 tasks pass.

## Guards against
Sprawling skills, dead triggers, a skill library nobody can navigate.
