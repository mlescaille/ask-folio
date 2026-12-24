# ask-folio Ontology & RDF 1.2 Reference

## Prefixes

```turtle
@prefix :       <https://example.com/kg/> .
@prefix e:      <https://example.com/kg/edge/> .
@prefix af:     <https://ask-folio.dev/ns#> .
@prefix schema: <https://schema.org/> .
@prefix xsd:    <http://www.w3.org/2001/XMLSchema#> .
```

## RDF 1.2 Reifier Syntax (Annotated Edges)

Every relationship triple uses Turtle 1.2 annotation syntax so the plain triple is asserted *and* named edge metadata hangs on it:

```turtle
:me af:owned :proj-drift ~ e:drift-owned {|
    af:impact "Built Drift, an open-source local-first trace diffing tool backed by SQLite." ;
    af:showsSkill :sk-observability, :sk-distributed-systems ;
    af:confidence 1.0 ;
    af:source <https://github.com/example/drift> ;
    af:review af:Confirmed ;
    af:validFrom "2025"^^xsd:gYear
|} .
```

## Node Classes

| Class | Parent | Purpose |
| :--- | :--- | :--- |
| `schema:Person` | — | The subject (`:me`), with `schema:name`, `schema:jobTitle`, `schema:url`, `schema:description` |
| `schema:Organization` | — | Employers, universities, communities |
| `af:Role` | `schema:OrganizationRole` | Roles/titles held (`schema:roleName`, optional `af:dayJob true`) |
| `af:Project` | `schema:CreativeWork` | Software, systems, migrations, communities, talks |
| `af:Story` | `schema:CreativeWork` | First-person published narrative of how work happened |
| `af:Skill` | `schema:DefinedTerm` | Demonstrated capability (`schema:name` + repeatable `af:alias` routing keywords) |
| `af:Interest` | `schema:DefinedTerm` | Active question or theme the person is exploring, linked via `af:explores` to concrete examples |
| `af:Decision` | `schema:Thing` | Architectural, process, or career decision |
| `af:Tool` | `schema:Thing` | Language, library, platform, or open standard |
| `af:Page` | `schema:WebPage` | First-person public page (IRI = public URL; shown in Files panel) |
| `af:Repo` | `schema:SoftwareSourceCode` | Public GitHub/Git repository (`schema:codeRepository`) |
| `af:Todo` | — | Explicit gap for the owner (`af:todoFor`, `af:question`) |

## Edge Kinds

- **Evidence edges (`af:EdgeKind`):** `af:led`, `af:envisioned`, `af:owned`, `af:contributedTo`, `af:builtWith`, `af:ledTo`, `af:unblocked`, `af:documentedIn`, `af:explores`
- **Structural edges (`af:StructuralKind`):** `af:heldRole`, `af:atOrganization`, `af:hasRepo`

## Confidence Rubric

- `1.0` — First-person public writing or explicit owner confirmation states this directly.
- `0.9` — Public repo or site states it, lightly paraphrased.
- `0.7` — Clearly implied, but the edge verb (`led` vs `contributedTo`) needs owner confirmation.
- `< 0.7` — **Do not assert on a public edge.** Create an `af:Todo` instead.

## Valid Time Rules

Use the coarsest known XSD precision: `xsd:date` (`"2020-09-28"`), `xsd:gYearMonth` (`"2025-04"`), or `xsd:gYear` (`"2024"`).
- `af:validFrom` only = still current
- Both `af:validFrom` and `af:validUntil` = closed interval
- Neither = dates unknown (surfaced as a gap, never treated as "all time")
