# ch-ch-changes

**You're listening to your repo. It has been a busy week.**

ch-ch-changes turns a release, a pull request or your week of commits into a 2 to 5 minute
radio show with two hosts. It lands in your podcast app. Every line links to the commit it
came from.

The hosts:

- **Hype** explains what changed, and is a little too excited about it.
- **Receipts** is the skeptic. Asks why it matters. Keeps asking for the commit SHA.

Receipts always gets the SHA. That's the joke, and it's also how the tool works.

It's an [Agent Skill](https://agentskills.io) for Claude Code and Codex, a small CLI, and a
GitHub Action. ElevenLabs does the voices. Node 18+, zero dependencies, no ffmpeg.

Status: version 0.1.0. 51 tests pass, all offline, with the ElevenLabs API mocked. The first
real episode has not aired yet. Details in [Honest limits](#honest-limits).

## The 15-second demo

This is the script for the demo video. It has not been recorded yet.

```
0:00  Terminal: git push --tags
0:03  The Action runs. "Ep. 12: v1.4.0" appears in the feed.
0:05  A podcast app plays it. Two voices:
        HYPE      47 commits, and someone finally fixed the flaky test.
        RECEIPTS  [laughs] PR #212! Which commit, though?
        HYPE      6dff37d.
0:11  The transcript page. Each line, with links to the commits and PRs it cites.
0:14  End card: "ch-ch-changes. Your repo has a radio show."
```

## Why

Release notes get skimmed. A four-minute episode gets played on the bus, by people who will
never open CHANGELOG.md: your users, your team, you on Monday morning.

The problem with AI podcasts is that they make things up. A host says "uploads are 40% faster
now" because it sounds good. Nobody measured that. Here the hosts can only say what git says,
and anything else is cut before it's voiced.

## Try it

Install the skill.

Claude Code:

```
/plugin marketplace add nicovlr/ch-ch-changes
/plugin install ch-ch-changes@ch-ch-changes
```

Codex and other agents that read `~/.agents/skills`:

```bash
npx skills add nicovlr/ch-ch-changes --skill ch-ch-changes -a codex -g -y
```

Or clone the repo and copy `skills/ch-ch-changes` into `~/.claude/skills/` or `~/.agents/skills/`.

Put your ElevenLabs key in your shell, not in the chat:

```bash
export ELEVENLABS_API_KEY=...
```

Then, in your repo, ask your agent:

- "make a podcast episode about v1.4.0"
- "a podcast about PR 212"
- "my week in code, as a podcast" (add "across ~/code/api and ~/code/web" for several repos)

The agent collects the facts, writes the script, runs the checker, shows you the cost, and
waits for your yes before it spends anything.

No agent? The CLI works by hand. From a clone (`npm link` gives you `cccc`):

```bash
cccc collect release v1.4.0                  # -> episodes/<slug>/facts.json
# write episodes/<slug>/script.md yourself
cccc verify episodes/<slug>/script.md        # -> script.verified.md, cuts listed
cccc render --dry-run episodes/<slug>/script.verified.md
cccc render episodes/<slug>/script.verified.md
cccc feed --base-url https://you.github.io/your-repo/
```

Want to see it without a key? The example works offline:

```bash
cd examples/tiny-http-v1.4.0
node ../../bin/cccc.js verify script.md
node ../../bin/cccc.js render --dry-run script.verified.md
```

## The script format

One line per turn. Refs at the end.

```
HOST_A: 47 commits from 3 people since v1.3.0. [refs: v1.3.0, v1.4.0]
HOST_B: Fine. What's the headline? [refs: none]
HOST_A: Someone finally fixed the flaky test! [refs: #212]
HOST_B: [laughs] PR #212! Which commit, though? [refs: #212]
HOST_A: 6dff37d. [refs: 6dff37d]
```

Refs are commit SHAs (7 characters or more), PR numbers, or the release tag. `[laughs]` and
friends are ElevenLabs v3 audio tags. Refs are never read aloud.

## How it stays honest

1. `collect` reads git (and gh, if you have it). No LLM. It writes `facts.json`: commits, PRs,
   release notes, stats, people. Email addresses stay out, since this file gets published.
2. The agent writes the script. Every line cites its refs.
3. `verify` cuts any line that:
   - cites a ref that isn't in facts.json,
   - mentions a PR number or SHA that isn't there,
   - says a number in digits that neither its refs nor the release stats contain,
   - names someone mid-sentence who isn't in facts.json,
   - makes a claim and cites nothing.
4. `render` refuses a script that skipped verify, or whose facts.json changed after it.
5. The transcript goes online next to the audio, every line linked to its commits.

Here is verify on the example script. Three lines didn't make it:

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

Sorry, Bob. You were never in the git log.

What verify can't catch: a wrong sentence made of right parts. "PR 212 broke uploads" cites
#212, uses no new number, names nobody, and passes. Numbers are checked for presence, not
meaning: "3 times faster" passes if a 3 sits in the cited facts. Numbers spelled out in words
are not checked at all; the skill tells the agent to use digits for anything factual. An
unknown name at the very start of a sentence only raises a warning. Verify is a filter for
invented facts. It's not a fact-checker. The transcript with links is there so a human can be.

## Every release, on its own

There's a GitHub Action. Copy [examples/github-workflow.yml](examples/github-workflow.yml) to
`.github/workflows/podcast.yml`, add `ELEVENLABS_API_KEY` to your repo secrets, and turn on
GitHub Pages for `/docs` on your default branch.

On each published release it collects the facts, gets a script, verifies it, renders it,
rebuilds `docs/feed.xml`, and commits to your default branch. Paste
`https://<you>.github.io/<repo>/feed.xml` into any podcast app that can follow a show by URL.

The script needs an LLM, and CI has none. Pick one:

- **Claude writes it in CI.** Add `ANTHROPIC_API_KEY`. The Action runs
  `anthropics/claude-code-action@v1` with this skill. Costs Anthropic tokens every release.
- **You write it first.** Have your agent write the script before you tag, commit it, and
  point the `script` input at it. No LLM in CI, and you read every line before anyone hears it.

Verify runs either way. There's a commented-out schedule in the example for a weekly show.

## Cost

- `collect`, `verify`, `feed`: free.
- The script: written by the coding agent you already pay for. No extra LLM bill.
- The voices: about $0.08 per 1,000 characters, assumed (see limits). Speech runs about 15
  characters a second, so a 4-minute episode is about 3,600 characters, about $0.29.
- `render --dry-run` prints the estimate first. `render` refuses to go over $1 unless you pass
  `--max-usd`.
- Hosting: GitHub Pages, free. A 4-minute episode at 128 kbps is about 3.8 MB. The 1 GB Pages
  limit holds roughly 250 of them. `feed` warns you past 80% of it.

## What it won't do

No video. No hosted web app. It won't explain a whole codebase; it talks about what changed.
No music, no jingles, no voice cloning. No Spotify upload: Spotify and Apple can read your RSS
feed, but you submit it to them yourself.

## Honest limits

- **Never run against the real ElevenLabs API yet.** Everything is tested with a mocked
  `fetch`. Request fields come from ElevenLabs' OpenAPI spec, read on 2026-12-17.
- **Price is an assumption.** $0.08 per 1,000 characters is the v3 speech rate; Text to
  Dialogue is assumed to cost the same. Check your usage page after the first episode, and set
  `CCCC_USD_PER_1K` if it's different.
- **Default voices have a date.** The defaults are the two voices from ElevenLabs' own Text to
  Dialogue quickstart. ElevenLabs says its default voices expire on 2026-12-31, and Voice
  Library voices are not available through the API on the free tier. Choose your own with
  `--voice-a` / `--voice-b`, `CCCC_VOICE_A` / `CCCC_VOICE_B`, or `ch-ch-changes.json`.
- **Chunk seams.** ElevenLabs asks for 2,000 characters or less per request, so a 4-minute
  episode is two requests. Request stitching isn't available for `eleven_v3`, so the chunks are
  voiced separately with the same seed. You might hear the join.
- **MP3 joining** strips each chunk's ID3 tags and Xing/Info frame and lays the frames end to
  end. It works because every chunk is requested in the same format. Tested on synthetic
  frames only.
- **`--engine studio`** uses ElevenLabs Studio podcasts. Studio writes its own script from your
  verified lines, so nothing guarantees the audio matches them. The create, poll and download
  flow is untested against the real API.
- **The Action has not run in a real workflow yet**, and neither has its claude-code-action step.
- **Week mode reads local clones.** It won't fetch repos you haven't cloned.
- **The cover art is a placeholder**: a waveform and a red ON AIR dot, drawn in code. Use
  `--image` for your own (Apple wants 1400 to 3000 px, square).
- Commercial use of ElevenLabs audio needs a paid ElevenLabs plan. Their terms, not mine.

## Compared with

Checked on 2026-12-17.

| | Makes | Every line checked against git | Podcast feed |
|---|---|---|---|
| **ch-ch-changes** | A 2 to 5 min two-host episode per release, PR or week | Yes | Yes, RSS on GitHub Pages |
| [BandarLabs/gitpodcast](https://github.com/BandarLabs/gitpodcast) (813 stars) | A podcast that explains a whole repository | No | No |
| [notebooklm-py](https://github.com/teng-lin/notebooklm-py) (about 20.6k stars) | Unofficial API and agent skill for Google's notebook tool, whose audio overviews turn any source into a two-host show | No | No |
| [HyperFrames "PR to video"](https://github.com/heygen-com/hyperframes) | A short video about one pull request | No | No |

gitpodcast's last push was in August 2025. HyperFrames makes video, not audio. notebooklm-py
is great for any document; it doesn't know what a commit is.

## Layout

```
skills/ch-ch-changes/SKILL.md        the skill
skills/ch-ch-changes/scripts/        the CLI (cccc.js) and its lib/, no dependencies
action.yml                           the GitHub Action
examples/tiny-http-v1.4.0/           facts.json, a draft script, the verified script
tests/                               node --test, offline
```

Run the tests with `npm test`.

## License

MIT. Made by [nicovlr](https://github.com/nicovlr). The name is a nod to a song title. No
lyrics were harmed.
