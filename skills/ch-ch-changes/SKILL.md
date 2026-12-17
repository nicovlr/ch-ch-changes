---
name: ch-ch-changes
description: Turn a GitHub release, a pull request or a week of commits into a 2 to 5 minute two-host podcast episode voiced by ElevenLabs Text to Dialogue, with a transcript that links every line to a commit or PR and an RSS feed for GitHub Pages. Facts come from git and gh only; you write the script, a checker cuts any line whose PR numbers, SHAs, numbers or names are not in the collected facts. Use when the user asks for a podcast, audio recap, radio show, changelog episode, "what changed this week", "my week in code" or an episode for a release, tag or PR.
license: MIT
compatibility: Node 18+ and git. gh (logged in) for PR mode and richer release data. ELEVENLABS_API_KEY and network access for the audio step only. No ffmpeg, no npm install.
metadata:
  author: nicovlr
  version: "0.1.0"
allowed-tools:
  - Bash(node "${CLAUDE_SKILL_DIR}/scripts/cccc.js" collect *)
  - Bash(node "${CLAUDE_SKILL_DIR}/scripts/cccc.js" verify *)
  - Bash(node "${CLAUDE_SKILL_DIR}/scripts/cccc.js" render --dry-run *)
  - Bash(node "${CLAUDE_SKILL_DIR}/scripts/cccc.js" feed *)
---

# ch-ch-changes: your repo has a radio show

Two hosts talk through what changed. You write their lines. The tool makes sure they only say
what git says, then ElevenLabs voices it.

`CCCC` below means `node "${CLAUDE_SKILL_DIR}/scripts/cccc.js"` (the `scripts/cccc.js` next to
this file, if your agent has no `CLAUDE_SKILL_DIR`). Run it from the user's repo.

## 1. Collect the facts (free, no LLM)

Pick the mode from the request:

```bash
CCCC collect release v1.4.0            # since the previous tag; --from v1.2.0 to choose
CCCC collect pr 212                    # or a PR URL; needs gh
CCCC collect week --author me          # my week; --repos ~/code/a,~/code/b for several repos
```

Add `--no-gh` if gh is missing or offline. It prints `episodes/<slug>/facts.json`. Read that
file. It is everything the hosts may claim: stats, commits (SHA, author, subject, body),
PRs, release notes, people.

If `stats.commits` is 0, stop and tell the user there is nothing to talk about.

## 2. Write `episodes/<slug>/script.md`

Format, one spoken line per line:

```
# tiny-http v1.4.0

HOST_A: 47 commits from 3 people since v1.3.0. [refs: v1.3.0, v1.4.0]
HOST_B: Fine. What's the headline? [refs: none]
HOST_A: Someone finally fixed the flaky test! [refs: #212]
HOST_B: [laughs] PR #212! Which commit, though? [refs: #212]
```

The hosts:

- **HOST_A, "Hype"**: explains what changed, a little too excited about it.
- **HOST_B, "Receipts"**: the skeptic. Asks "why does it matter?" and, once or twice an
  episode, asks for the commit SHA. That is the running joke. Do not overdo it.

Length: speech runs about 15 characters a second. A PR: 1,500 to 2,500 characters. A release
or a week: 2,500 to 4,000 (about 3 to 4.5 minutes). Never over 4,500 unless asked.

The `#` line is the episode title. Leave out the episode number: the feed numbers episodes.

Shape: a one-line cold open with the biggest change, the headline numbers, three to five
segments on the PRs or commits that matter most (what changed, then HOST_B asks why it
matters), thanks to the people in `facts.people`, a short sign-off.

Rules. `verify` enforces most of them, so breaking them only gets lines cut:

1. Every line that states a fact ends with `[refs: ...]`: commit SHAs (7+ characters), PR
   numbers (`#212`, or `owner/repo#212` when the week spans several repos) or the release tag.
   Lines with no facts in them use `[refs: none]`.
2. **Digits are claims.** Write a number in digits only if it is in facts.json, in the stats
   or in the cited commit or PR. Spell out everything else ("two hosts", "one run in twenty")
   or leave it out. Do not compute new numbers: no percentages, no sums.
3. Names: only people from `facts.people`. No invented reviewers, teams or companies.
4. Why it matters: use the commit or PR body. If facts.json does not say why, the hosts say
   the commit does not say. Never guess intent.
5. Spoken English, short sentences. No markdown, URLs or emoji inside lines. Say "PR 212",
   not the SHA, except for the running joke.
6. Audio tags such as `[laughs]`, `[sighs]`, `[excited]`, `[whispers]` are fine, one every
   few lines at most. No music, no sound effects, no song lyrics.
7. Another language? Write the script in it and pass `--language <code>` to render.

## 3. Verify

```bash
CCCC verify episodes/<slug>/script.md
```

It writes `script.verified.md` and `verify-report.json` and prints every cut line with its
reason. Fix a cut by citing the right ref or removing the claim, then verify again. Never
edit facts.json to make a line pass. Read the warnings too: an unknown capitalized word at
the start of a sentence is only a warning, so check it is not an invented name.

## 4. Show the cost, ask, render

```bash
CCCC render --dry-run episodes/<slug>/script.verified.md
```

Show the user the verified script (or its first lines and the cut count) and the dry-run line,
for example "about 3 min 50 s, estimated $0.28". Ask before rendering: it spends ElevenLabs
credits. Then:

```bash
CCCC render episodes/<slug>/script.verified.md
```

It needs `ELEVENLABS_API_KEY` in the environment. If it is missing, tell the user to export it
in their shell. Never ask them to paste the key into the chat. Render refuses to spend more
than $1 unless given `--max-usd`. Voices: `--voice-a` / `--voice-b` or `CCCC_VOICE_A` /
`CCCC_VOICE_B`.

It writes `episode.mp3`, `transcript.html` (every line, linked to its commits and PRs) and
`episode.json`. Give the user the paths.

`--engine studio` uses ElevenLabs Studio podcasts instead. Studio writes its own script from
the verified lines, so the audio is not checked. Only use it if the user asks, and say so.

## 5. Publish the feed (optional)

```bash
CCCC feed --base-url https://<owner>.github.io/<repo>/
```

It copies episodes into `docs/`, writes `docs/feed.xml` (podcast RSS) and `docs/index.html`, and
a cover if there is none. The user turns on GitHub Pages for `docs/` on their default branch,
then pastes the feed URL into a podcast app. Do not commit or push unless the user asks.

For every release, the repo's GitHub Action does steps 1 to 5 on its own. See the README.
