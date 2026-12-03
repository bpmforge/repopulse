# Disclosure policy

What we do when Repo Pulse, the Rule Lab (docs/design/RULE_LAB.md) or anyone on the
project finds a real weakness in **someone else's** project. For weaknesses in Repo Pulse
itself, see [SECURITY.md](../SECURITY.md).

## The rule

A real weakness found in a third-party project is reported **privately to its
maintainers**, and we never publish it before they have acted on it.

- **Report privately.** Use the project's own security policy (its `SECURITY.md`,
  GitHub's "Report a vulnerability" button, or the contact it names). Without one, ask a
  maintainer for a private channel first; never put the details in a public issue, pull
  request or comment.
- **Check it first.** A Lab hit is a rule's opinion. Only a weakness a person has read and
  can reproduce is reported. A false positive is a fact about our rule, not about their
  code, and is counted as such.
- **Give them time.** We publish nothing about it until the maintainers have released a
  fix or told us they will not, and in any case not before 90 days from our report, unless
  they agree to an earlier date. If the weakness is being exploited, we follow their lead
  and the advisory process of their ecosystem.
- **Credit and advisory are theirs.** The fix, the advisory and its wording belong to the
  maintainers. We may say afterwards that a rule found it, linking to their advisory.

## What the Lab publishes, and what it never does

Published: rule-level numbers only. For each rule, its hits and measured precision, and
which projects (name and commit) it was measured on.

Never published, in this repository, a rulepack, release notes, the website, a benchmark
report or a chat: a finding in a third-party project with its file, line, snippet or
description. The Lab runner writes counts per rule and repository only, and refuses to
write its results inside this repository. A rule drafted from a weakness that is not yet
public waits, unpublished, until the advisory is.

## Tracking

Each report is tracked in a **private** list kept outside this repository (the project
files, not git): the project, the date reported, the channel, who reported it, the status
(reported, acknowledged, fixed, declined, published) and the date of each change. Nothing
in that list is copied into this repository.

## If we get it wrong

If something that should have stayed private is published by us, we take it down at
once, tell the maintainers, and record what happened and what changed so it does not
happen again.
