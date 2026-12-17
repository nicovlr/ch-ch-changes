# ch-ch-changes

Turns a release, a pull request or a week of commits into a short podcast episode with two voices,
using ElevenLabs. Every line of the script has to cite a commit or PR, and lines that mention
something not in git are cut before anything is voiced. Episodes go in an RSS feed on GitHub Pages.

It's an [Agent Skill](https://agentskills.io) for Claude Code and Codex, a small CLI and a GitHub
Action. Node 18+, no dependencies, no ffmpeg.

## Try it offline

```bash
git clone https://github.com/nicovlr/ch-ch-changes
cd ch-ch-changes/examples/tiny-http-v1.4.0
node ../../bin/cccc.js verify script.md
node ../../bin/cccc.js render --dry-run script.verified.md
```

`verify` on the example script:

```
Kept 18 of 21 lines.
Dropped 3:
  line 18 HOST_A: number 40 is not in facts for the cited refs
    HOST_A: It also makes uploads 40% faster. [refs: #214]
  line 19 HOST_B: unknown name "Bob"
    HOST_B: Says who? And thanks to Bob for the review, I guess. [refs: #214]
  line 20 HOST_A: unknown ref "#230"; text mentions unknown PR "#230"; unknown name "WebSockets"
    HOST_A: Plus PR #230 adds WebSockets. [refs: #230]
```

`render --dry-run` prints the character count and the estimated cost without calling the API.

## Install

Claude Code:

```
/plugin marketplace add nicovlr/ch-ch-changes
/plugin install ch-ch-changes@ch-ch-changes
```

Codex and other agents: `npx skills add nicovlr/ch-ch-changes`, or copy `skills/ch-ch-changes` into
`~/.claude/skills/` or `~/.agents/skills/`.

```bash
export ELEVENLABS_API_KEY=...
```

Then ask your agent "make a podcast episode about v1.4.0", "a podcast about PR 212" or "my week in
code, as a podcast". It collects the facts, writes the script, runs verify, shows you the cost and
waits for your yes before rendering.

By hand (`npm link` gives you `cccc`):

```bash
cccc collect release v1.4.0                  # episodes/<slug>/facts.json
# write episodes/<slug>/script.md
cccc verify episodes/<slug>/script.md        # script.verified.md
cccc render episodes/<slug>/script.verified.md
cccc feed --base-url https://you.github.io/your-repo/
```

## Script format

One line per turn, refs at the end:

```
HOST_A: 47 commits from 3 people since v1.3.0. [refs: v1.3.0, v1.4.0]
HOST_B: What's the headline? [refs: none]
HOST_A: The flaky upload test is fixed. [refs: #212]
HOST_B: [laughs] Which commit? [refs: #212]
HOST_A: 6dff37d. [refs: 6dff37d]
```

Refs are commit SHAs, PR numbers or the release tag. They aren't read aloud. `[laughs]` is an
ElevenLabs v3 audio tag.

## How the checking works

1. `collect` reads git (and gh if installed) and writes `facts.json`: commits, PRs, release notes,
   stats, names. No LLM, no email addresses.
2. The agent writes the script, citing refs on every line.
3. `verify` cuts a line if it cites a ref that isn't in facts.json, mentions an unknown PR or SHA,
   has a number that isn't in its refs, names someone who isn't in facts.json, or cites nothing.
4. `render` refuses a script that wasn't verified, or whose facts.json changed since.
5. The transcript is published with the audio, each line linked to its commits.

It catches invented facts, not wrong sentences built from real ones: "PR 212 broke uploads" passes.
Numbers are checked for presence, not meaning, and numbers written in words aren't checked.

## GitHub Action

Copy [examples/github-workflow.yml](examples/github-workflow.yml) to `.github/workflows/podcast.yml`,
add `ELEVENLABS_API_KEY` to the repo secrets and turn on GitHub Pages for `/docs`. On each release it
collects, verifies, renders, rebuilds `docs/feed.xml` and commits to the default branch.

The script needs an LLM. Either the Action runs `anthropics/claude-code-action@v1` with an
`ANTHROPIC_API_KEY`, or you commit the script before tagging and point the `script` input at it.

## Cost

About $0.08 per 1,000 characters (assumed, see below). A 4-minute episode is about 3,600 characters,
so about $0.29. `render` refuses to go over $1 unless you pass `--max-usd`. collect, verify and feed
are free. An episode is about 3.8 MB, so the 1 GB GitHub Pages limit holds about 250.

## Limits

- Not run against the real ElevenLabs API yet. The 51 tests use mocked requests.
- The price is an assumption: $0.08/1K is the v3 speech rate, and Text to Dialogue is assumed to be
  the same. Set `CCCC_USD_PER_1K` if it isn't.
- The default voices come from ElevenLabs' quickstart, and ElevenLabs says its default voices expire
  on 2026-12-31. Set your own with `--voice-a` / `--voice-b`.
- A 4-minute episode is two API requests of 2,000 characters max. You might hear the join.
- MP3 joining (strip ID3 and Xing frames, concatenate) is tested on synthetic frames only.
- `--engine studio` uses ElevenLabs Studio podcasts, which write their own script, so verify doesn't
  apply there. Untested.
- The Action hasn't run in a real workflow yet.
- Week mode only reads repos you have cloned locally.
- Commercial use of ElevenLabs audio needs a paid ElevenLabs plan.

## License

MIT
