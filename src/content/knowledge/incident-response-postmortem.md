---
title: "Incident response and postmortems: severity, the first fifteen minutes, roles, communication, and learning without blame"
summary: How to run an incident so it ends faster, from declaring it and setting severity, through mitigating before root-causing, the incident commander and other roles, status updates people can act on, preserving evidence, to blameless postmortems with action items that actually get done, and on-call that people can sustain.
category: reliability
tags: [Incident response, Postmortem, SRE, On-call]
created: 2026-11-22
---

For on-call engineers and team leads who want incidents to end faster and happen less often; no tooling is assumed. The practices follow Google's *Site Reliability Engineering* book (the chapters "Managing Incidents" and "Postmortem Culture") and PagerDuty's public incident response guide, re-read in November 2026 and adapted to small teams. There are no commands to run here: the technical steps for each layer are in [Linux triage](/knowledge/linux-server-essentials/#the-first-five-minutes-on-a-sick-server), [Kubernetes](/knowledge/kubernetes-essentials/#when-a-pod-wont-run), [networking](/knowledge/networking-fundamentals/#debugging-layer-by-layer) and [nginx 502/504](/knowledge/nginx-reverse-proxy/#when-it-breaks-status-codes-and-their-log-lines).

## The shape of an incident

```plaintext
    impact      alert    ack declared    mitigated   resolved
 ──────┬──────────┬───────┬──────┬───────────┬───────────┬────▶
       │◀ detect ▶│
       │◀──────── time to mitigate ─────────▶│
       │◀────────────── incident duration ──────────────▶│
```

- **Detection** is the gap between users being hurt and someone being alerted; a long one means monitoring is missing, and is itself a reason for a postmortem.
- **Mitigated** means users are no longer hurt, even if the cause is unknown. **Resolved** means it has stayed that way and temporary measures are understood. The rest of this note is about shrinking each span, then making the next incident less likely.

## What counts as an incident, and how bad it is

An incident is anything that hurts users or puts data at risk and needs a coordinated response now. Severity describes the **impact**, not the cause or how hard the fix looks:

| Severity | Impact | Response |
|---|---|---|
| SEV1 | Core service down or data loss/exposure for many users | Page immediately, incident commander, updates every 30 minutes, status page |
| SEV2 | Major feature broken or badly degraded, or a subset of users fully blocked | Page, incident commander, regular updates |
| SEV3 | Minor feature broken, workaround exists, few users affected | Handle in working hours, ticket |
| SEV4 | Cosmetic or internal-only problem | Normal backlog |

- **Declare early, downgrade later.** Calling a SEV2 that turns out to be a SEV3 costs a few minutes of attention; discovering an hour in that something was a SEV1 costs much more.
- Write the definitions down with examples from your own systems, so the on-call engineer at 3 a.m. doesn't have to judge alone.

## The first fifteen minutes

1. **Acknowledge** the page, so the escalation doesn't wake the next person.
2. **Assess the impact**: what is broken, for whom, since when. Dashboards and error rates first, theories later.
3. **Declare** the incident with a severity, and open a dedicated channel (for example `#inc-2026-11-22-checkout`). Everything about the incident goes there.
4. **Name an incident commander**, even if it's you for now.
5. **Send the first update**, even if it says only "investigating".
6. **Mitigate before you root-cause.** The goal is to stop the damage, not to understand it yet.
7. **Preserve evidence** before it disappears: logs from the crashed container, the state of the failing pod, a heap dump, the exact error message.

The SRE book's order of priorities sums it up: *stop the bleeding, restore service, and preserve the evidence for root-causing*.

## Mitigation first

Ask **"what changed?"** first. Most incidents follow a change: a deploy, a config change, a feature flag, an infrastructure change, a certificate that expired, a cron job, a traffic spike, a dependency's outage. Then reach for the fastest safe lever:

| Lever | When |
|---|---|
| Roll back the last deploy or config change | The incident started right after a change. Rolling back is usually faster and safer than fixing forward |
| Turn off a feature flag | The new code path is behind a flag |
| Fail over or drain a bad instance, zone or region | The problem is local to one place |
| Add capacity | Saturation: CPU, connections, queue depth |
| Shed or rate-limit load, block abusive traffic | A spike or an attack is overwhelming the system |
| Restart | Last resort, after capturing state; a restart destroys evidence and often only postpones the problem |

A mitigation that buys time is a success, even if the root cause is still unknown. Keep the change log of everything you try in the channel, with times.

## Roles

| Role | Does | Doesn't |
|---|---|---|
| **Incident commander (IC)** | Owns the incident: sets priorities, assigns work, decides, makes sure updates go out. Holds every role not delegated | Debug. The IC keeps the overview; once the IC starts reading logs, nobody is steering |
| **Ops / subject matter experts** | Investigate and change the system, reporting what they do and find | Make changes nobody else knows about |
| **Communications lead** | Writes updates for stakeholders and the status page | Speculate about causes in public |
| **Scribe** | Keeps a timestamped timeline of findings, decisions and actions | |

In a small team, one person often holds several roles, and that's fine for small incidents. As soon as the incident is a SEV1 or runs long, split at least the IC from the person doing the hands-on work. Hand over explicitly ("You're now IC; current status is…"), and rotate people out of long incidents before they're exhausted.

## Communication people can act on

Updates go out on a fixed rhythm (every 30 minutes for SEV1 and SEV2) even when nothing changed, because silence makes everyone start their own investigation in your channel.

```text
[SEV2] Checkout errors: update 3 (14:35 ICT)
Impact: about 8% of checkout requests fail with 502 since 14:05. Other pages are normal.
Status: release 1.42.0 rolled back at 14:30; error rate is falling.
Next: confirm recovery, keep 1.42.0 blocked until the cause is known.
Next update: 15:05, or sooner if anything changes.
IC: <name> · Channel: #inc-2026-11-22-checkout
```

- Say what users experience, in numbers, and what you're doing, not how you feel about it.
- Customer-facing updates (status page) are shorter and contain no internal details or guesses about the cause.
- Never estimate a fix time you don't have; give the next update time instead.

## Ending the incident

- Close it when the impact is gone **and** has stayed gone for a while (for example, error rate and latency back to normal for 30 minutes), not when the first graph turns green.
- Send an all-clear message with the duration and impact, and say that a postmortem will follow.
- Open the follow-up tickets immediately: removing temporary mitigations, the postmortem, anything risky left in place.

## Blameless postmortems

Common reasons to write one, from the SRE book: user-visible downtime or degradation beyond a threshold, **any** data loss, an on-call intervention such as a rollback or rerouting traffic, a resolution time above a threshold, and a **monitoring failure** (users or humans noticed before the alerts did). Agree on the triggers before you need them.

**Blameless** means the postmortem looks for the contributing causes in systems and processes without blaming a person or team. People act on the information and tools they had at the time; if one person's mistake could take production down, the real question is why the system allowed it. Blame makes people hide details, and the next postmortem learns less.

A structure that works:

```text
Title, date, authors, severity, status (draft / reviewed / actions complete)

Summary            Three sentences: what happened, impact, how it was resolved.
Impact             Who was affected, how many, for how long, data loss, money, SLO budget used.
Timeline           Timestamped facts: first signal, detection, escalation, key findings,
                   mitigation, resolution. Include detection delay (start -> first alert).
Root cause and     What made this happen, and what made it worse or longer. Usually several
contributing       factors, not one "root cause".
factors
What went well     Keep doing these.
What went wrong    Without names.
Where we got lucky Things that would have made it worse on another day.
Action items       Each with an owner, a priority and a due date, labelled
                   prevent / detect / mitigate.
```

- **Write it within a few days**, while memory is fresh, from the scribe's timeline and the channel history.
- **Ask "why" more than once**, but don't force a single chain; "5 whys" tends to stop at the first human action. Look for several contributing factors: missing tests, an alert that didn't exist, a runbook that was wrong, a deploy without a canary.
- **Good action items are specific and owned**: "Alert when checkout error rate > 2% for 5 minutes (owner, due date)", not "improve monitoring". Prefer fixes that make the mistake impossible over "be more careful".
- **Review it together**, then publish it widely. Track action items to completion; a postmortem with open action items six months later is a promise that the incident will happen again.

## On-call people can sustain

- **Every page must be actionable and urgent.** Review alerts weekly; delete or downgrade the ones that fired without anyone needing to act ([alerts that matter](/knowledge/prometheus-grafana-loki/#what-to-monitor)).
- **Every alert links to a runbook**: what it means, how to check, how to mitigate, who to escalate to.
- **An escalation policy** decides who gets paged next if nobody acknowledges within a few minutes.
- **Handover between shifts** covers open incidents, recent changes and anything flaky.
- Track pages per shift and time-to-acknowledge. A rotation that pages every night burns people out and makes them slower when it matters.

## Practice

- **Tabletop exercises**: walk through a scenario ("the primary database is gone") in a meeting, using the real runbooks.
- **Game days**: break something on purpose in a safe environment and run the full incident process.
- **Rotate the incident commander role**, so the process doesn't depend on one person.

## When the response itself goes wrong

| Symptom | Cause | Fix |
|---|---|---|
| Everyone is debugging, nobody has sent an update | No incident commander | Name one, even temporarily; the IC stops debugging |
| Two people change production at the same time and the picture gets worse | Nobody coordinates changes | Every change goes through the IC and is announced in the channel first |
| Stakeholders keep asking "any news?" in the incident channel | Updates are irregular or missing | A fixed update rhythm, posted to a separate stakeholder channel |
| The incident is closed and comes back an hour later | Closed when the first graph turned green | Close only after a stable period, and keep the mitigation until the fix ships |
| The same incident happens again months later | Postmortem action items were never done | Owners and due dates on every action item, reviewed until closed |
| On-call people are exhausted and slow to respond | Too many pages that need no action | Weekly alert review; delete or downgrade alerts nobody acts on |

## Going further

- **SLOs and error budgets** decide which degradations are incidents and how much risk releases may take.
- The SRE book chapters "Being On-Call", "Managing Incidents" and "Postmortem Culture", and PagerDuty's open incident response guide (response.pagerduty.com).
- Incident tooling (incident.io, FireHydrant, PagerDuty, Grafana IRM) automates channels, roles, timelines and status pages once the process itself works.
- The "Learning from Incidents" community for going beyond root cause towards how work is actually done.
