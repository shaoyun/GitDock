# GitDock

English | [简体中文](README.zh-CN.md)

A **macOS multi-project Git client** built with `nsh` (TSX + QuickJS native runtime). Add multiple local project folders and GitDock automatically discovers all Git repositories inside, presenting branches, commit history, and working tree changes in a clean three-pane layout.

![GitDock Preview](docs/preview.png)

## Layout Overview

| Left Pane: Projects | Center Pane: Git History | Right Pane: Changes & Commit |
| --- | --- | --- |
| Repositories grouped by project folder with current branch | Color-coded Git Graph, commit details & file diffs | Stage, commit, push, and pull |

## Features

### Projects & Repositories
- Add any local folder via folder picker, path input, or drag-and-drop; recursively discovers Git repositories
- Standalone repositories open directly at the top level; multi-repo folders are grouped and collapsible
- Filter projects, repositories, and branches in the sidebar; right-click to reveal in Finder, refresh, or remove
- Drag projects in the left list to reorder them; the order is saved, and the context menu can also move a project up or down

### Git History
- Color-coded Git Graph topology with distinct markers for `HEAD` and merge commits
- Branch, remote branch, and tag badges; collapses extra badges into `+N` with full list in the detail panel
- Top dropdown to view **Current Branch / All Branches / Any Local or Remote Branch** without running `checkout`
- Real-time filtering by commit message, author, hash, or ref name
- Inspect full commit messages, changed files, line stats, and file diffs in a resizable detail panel
- Strict column clipping with single-line ellipsis so long content never overlaps adjacent columns

### Commit Context Menu
- **Cherry-Pick**: Automatically passes `-m 1` for merge commits; alerts on conflicts and refreshes working tree
- **New Branch from Here…**: Optionally check out the new branch immediately after creation
- **New Tag…**:
  - Create lightweight tags (empty message) or annotated tags (with message)
  - **Smart tag name suggestion** based on the latest reachable tag: updates dates to today, increments trailing sequence numbers, and resets sequence numbers to `001` when the date changes (e.g., `v2026-12-01.sync.001` → `v2026-12-07.sync.001`); skips suggestion if no date/sequence pattern matches
  - Optional **Push tag to remote** checkbox

### Branch Management
- Unified branch manager dialog: search, checkout, create from any branch, merge, rebase, rename, and delete (with force-delete confirmation)
- Set or unset upstream tracking branches; Fetch / Pull / Push support

### Changes & Commit
- Grouped by Staged, Unstaged, and Untracked files with Tree and Flat view modes
- File-level and directory-level stage, unstage, and discard with line addition/deletion stats
- Commit, Commit & Push, Pull, and Push; quick "Push & Track" and "Set Upstream" actions when upstream is missing
- Changes pane actions use icon-plus-label buttons; semantically clear icons such as refresh and close, and secondary actions in a narrow pane, keep the icon only and explain it with a tooltip
- Collapsible Changes & Commit pane with a toggle button in the history toolbar and persisted visibility state

## Development

Requires the `nsh` CLI.

```bash
nsh dev                        # Run in development mode with hot reload
nsh check                      # Type check with TypeScript
nsh test                       # Run automated tests
nsh package --target macos     # Package macOS app (.nsh/out/GitDock.app)
```

Pushing a tagged commit starts GitHub Actions, which builds `GitDock-macos-<tag>.zip` and uploads it as an Actions artifact and GitHub Release asset. See `design_doc/ci/macos-tag-artifacts.md`.

## Project Structure

```
App.tsx                  Entry point: window, application menu, and three-pane layout
nsh.json                 App configuration (name, bundle ID, icon, capabilities)
src/components/          UI components (sidebar, history, changes, dialogs, icons)
src/services/            Git CLI wrapper, repo scanner, graph layout, local storage
src/store/               Reactive stores (workspace & repository detail)
App.test.tsx             Automated test suite
```

## Notes

GitDock executes operations via the system `git` binary and inherits your existing SSH keys and credential helpers.
