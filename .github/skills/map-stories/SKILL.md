---
name: map-stories
description: Build a user story map with activities, steps and release lines, then pick the thinnest end-to-end first release. Use when slicing feels arbitrary, the backlog is a flat list, or nobody can say what release 1 is.
---
# map-stories

Lineage: Jeff Patton's story mapping, the walking skeleton.

## Steps
1. Activities, left to right, in the order users do them.
2. Steps under each activity, sorted top to bottom by priority.
3. Draw release lines. Release 1 is the thinnest path that touches every activity.

## Output
`story-map.md`.

## Done when
Release 1 touches every activity and could be shown to a real user.

## Guards against
Building one layer or one activity "fully" first.
