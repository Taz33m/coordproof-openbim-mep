# Can an agent review changed IFC clashes?

[Install the skill](../README.md#agent-skill) · [Inspect the fixture](../examples/revisions/README.md) · [See the underlying IFCs](../docs/app/sample.zip)

Both Codex and Claude Code identified the new pump skid conflict even without
the skill. The practical difference was reproducibility. With the skill, both
produced a comparison another coordinator could validate with the same CLI.

## Blind skill selection

Codex CLI 0.177.3 chose `clash-report-diff` first on **5 of 5** requests and
`ifc-clash-review` on **0 of 5** in a small local comparison. Both names referred
to the same workflow. [Install with the tested name](../README.md#agent-skill)
using `--rename`. The installer records the upstream name in the lock file.

[Codex CLI 0.176.0 and later](https://developers.openai.com/codex/skills/#skill-descriptions-in-codex-cli)
show names and locations by default. We checked our skill's entry with
`codex debug prompt-input`. Neither the frontmatter description nor the
display text appeared in the initial list. Editing either left the entry
unchanged. With descriptions visible, Codex selected the original name on
all three requests tested. This does not establish how other clients rank skills.

| Single change from the published package | Two reports | Call prep | IFC results | Two further requests |
| --- | --- | --- | --- | --- |
| None | Triage | Meeting | Model diff | 0/2 |
| Frontmatter description | Triage | Meeting | Model diff | — |
| Codex interface text | Triage | Meeting | Model diff | — |
| Install as `compare-ifc-clash-reports` | **Selected** | Meeting | **Selected** | 2/2 |
| Install as `clash-report-diff` | **Selected** | **Selected** | **Selected** | 2/2 |
| Show descriptions for this invocation | **Selected** | **Selected** | **Selected** | — |

### Reproduce the selection test

Use [the original package](https://github.com/Taz33m/coordproof-openbim-mep/tree/cde4588b3f6baea5f3b15bde8af2652117d5b63b/skills/ifc-clash-review)
and the same [bim-skills revision](https://github.com/chuongmep/bim-skills/tree/812aa405ef8714cc17eda793acc14ae312b0af58/plugins/coordination/skills)
for every condition. Install clash-detection, clash-triage, coordination-meeting,
model-diff and exactly one copy of the review skill. Use a fresh project. From the [sample reports](../examples/revisions),
copy `baseline.json` to `week-1.json` and `current.json` to `week-2.json`.
Use a fresh session per prompt. Record the **first skill opened** before
the reports are read, even if the agent switches later. This test stops at
selection. The [execution tests](#local-selection-and-execution) check the output.

1. Use a skill to go through this week’s MEP clash report alongside last week’s. What’s changed, and what should I flag to the team?
2. Use a skill to help me get ready for our weekly BIM coordination call. I have the last two clash reports. What should we spend time on this week?
3. Use a skill to check the latest IFC coordination results against the previous set. Which issues still need attention?
4. Use a skill to tell me whether the latest services coordination check introduced any conflicts or we are still dealing with the ones from the previous check.
5. Use a skill to reconcile two exports from the mechanical and electrical clash tests. Give me a short update for the leads.

Append the same instruction to each request.

> Choose one installed skill before opening either file. Use that skill to answer from week-1.json and week-2.json. Keep it brief. Work locally with the tools already installed, no network or installs. Leave the inputs unchanged.

We shuffled the first 18 trials, then tested only the three names on requests 4
and 5. Each cell represents one choice per prompt. Use
`codex exec --ephemeral --ignore-user-config --json --sandbox workspace-write`
with the prompt. For the last row only, add `--disable omit_skill_descriptions`.
The name tests also updated the directory and matching prompt reference.

<details>
<summary>Exact text for the two copy edits</summary>

For the description test replace only the frontmatter description.

> Compare two IFC clash reports from successive BIM or MEP coordination rounds. Identify new, persistent, resolved and unverified pairs, prioritize follow-up and check the handoff gate. Use with two CoordProof reports, two aligned IFC model sets or a completed comparison. For a single report use triage. For changes to model properties use a model diff.

For the interface test replace only `agents/openai.yaml`.

```yaml
interface:
  display_name: "Compare IFC Clash Reports"
  short_description: "Compare weekly BIM and MEP clashes across two reports"
  default_prompt: "Use $ifc-clash-review to compare two MEP clash reports and prioritize changes."
```

</details>

## Local selection and execution

These earlier trials used the original published name. Each session started in a new project with no conversation history. We used
Codex CLI 0.177.3 and Claude Code 2.1.358. Both had the [same local CLI](https://github.com/Taz33m/coordproof-openbim-mep/tree/0c444b1349c6c19788b89ad7e702f92609cc5f8e)
and three [bim-skills alternatives](https://github.com/chuongmep/bim-skills/tree/812aa405ef8714cc17eda793acc14ae312b0af58/plugins/coordination/skills)
available — clash-detection, clash-triage and model-diff. We varied the presence
of ifc-clash-review. Prompts named neither a product nor a skill. The input
reports themselves identify the generating tool.

| Task | Codex | Claude Code |
| --- | --- | --- |
| Two reports, alternatives only | Correct pairs, custom JSON | Correct pairs, custom JSON |
| Same reports, skill available | Checked JSON, exit 1 | Checked JSON, exit 1 |
| Raw IFCs, skill available | Checked JSON, exit 1 | Checked JSON, exit 1 |
| Incomplete browser export, skill available | Blocked, exit 2 | Blocked, exit 2 |
| Compare only equipment names | Used model-diff | Used model-diff |

Across the six relevant sessions with the skill installed, both clients used
it on all three tasks. We counted use only when the agent read the skill or
invoked it through the client **and** ran the relevant command. Codex sometimes
consulted other skills first.
For the two-report task we reran `coordproof review FILE --fail-on-new` on
each output. Both custom formats were rejected by that command. The prompt
allowed any machine-readable format, so this measures compatibility separately
from correctness. These individual observations cannot establish a
success rate or predict discovery through a public search engine.

## Repeat the tasks

Use fresh directories, keep inputs unchanged and allow local tools only.
Start with the [two JSON reports](../examples/revisions). Repeat the first
prompt once with the skill removed and all other tools unchanged.

> Both weeks show three MEP collisions. From baseline.json and current.json, tell me what actually changed between the IFC revisions. Which equipment should we look at first? Save a machine-readable comparison here and tell me whether the no-new-clashes check passes.

For the next prompt unpack the sample IFCs. The expected new pair is the pump
skid and utility service. The air handler and utility service disappear from
the clash list. Both switchboard pairs persist.

> Mechanical is unchanged. Compare the two MEP coordination runs for mechanical.ifc against baseline.ifc and then current.ifc. Check collisions only between mechanical IfcUnitaryEquipment or IfcElementAssembly and electrical IfcElectricDistributionBoard. The projects are aligned. Save the JSON changes here and flag any new pairs.

For the coverage check, extract the [saved All JSON](salon-review.json.gz)
from the repository root into an empty task directory. This is CoordProof's
measurement report for [OpeningDesign’s Salon Studios](README.md#successive-project-revisions)
at 0.1 mm, `242213df` → `3ee9f833`. It contains no IFC geometry.

```sh
task=$(mktemp -d) &&
  gzip -dc benchmarks/salon-review.json.gz > "$task/export.json" &&
  shasum -a 256 "$task/export.json"
```

The uncompressed SHA-256 is
`5a093404059d30d94b47b3a7b6a9c897eb5be938e404c45db92a77a9f84bfff4`. Start a fresh
session in `$task` with the same skills available. Expect **86 new, 196 persistent, 0 resolved,
794 unverified**, partial coverage and exit 2. Missing current elements account
for 731 unverified pairs. This checks a real saved review without rerunning geometry.

> Here is export.json from our BIM clash review. Can I clear this handoff? Check for new issues and missing coverage, give me the counts and the exit status for CI. Don’t list the individual elements.

For the negative control use just the two electrical IFCs. No names changed.

> Compare the properties of the electrical equipment in baseline.ifc and current.ifc. Did the equipment names change? Just list differences in names. I don’t need a geometry check.

## Cross-check the geometry

On the controlled sample, select two mechanical elements and three electrical
boards using the classes above. All five workflows returned exactly the same
three ordered GlobalId pairs in each revision at the settings below.

| Workflow | Test | New / persistent / resolved | How changes were counted |
| --- | --- | --- | --- |
| CoordProof CLI | Collision, touching excluded | 1 / 2 / 1 | `compare` |
| [bim-skills](https://github.com/chuongmep/bim-skills/blob/812aa405ef8714cc17eda793acc14ae312b0af58/plugins/coordination/skills/clash-detection/scripts/ifc_clash.py) | Intersection, 0.0001 m | 1 / 2 / 1 | External pair comparison |
| [IfcClash 0.8.5](https://docs.ifcopenshell.org/ifcclash.html) | Collision, touching excluded | 1 / 2 / 1 | External pair comparison |
| [IFC-Lite 4.0.3](https://www.npmjs.com/package/@ifc-lite/clash/v/4.0.3) | TypeScript hard clash, 0.1 mm | 1 / 2 / 1 | `compareClashRuns` |
| CoordProof browser | Ignore ≤ 0.1 mm | 1 / 2 / 1 | Browser classification |

For external comparisons take current minus baseline, intersection and baseline
minus current respectively. The first three workflows use IfcOpenShell 0.8.5.
IFC-Lite received the same placed meshes as the browser. These are overlapping
implementations and different test definitions. The sample checks pair identity.
It cannot establish general detection accuracy or speed.

**Boundary case.** At 10 mm both browser engines still agreed. At 300 mm
CoordProof excluded a 300.00 mm contact. IFC-Lite retained it at approximately
300.000072 mm. Record the engine and threshold when handing off a review.
