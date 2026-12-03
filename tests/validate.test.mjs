import assert from 'node:assert/strict';
import test from 'node:test';
import { createNodeAskFolio } from '../src/node.mjs';

test('validator catches missing source, low confidence on public edge, PrivateNotes leak, and bad date range', () => {
  const badGraph = `
@prefix :       <https://example.com/kg/> .
@prefix e:      <https://example.com/kg/edge/> .
@prefix af:     <https://ask-folio.dev/ns#> .
@prefix schema: <https://schema.org/> .
@prefix xsd:    <http://www.w3.org/2001/XMLSchema#> .

:me a schema:Person ; schema:name "Test Person" ; af:source <https://example.com/> ; af:review af:Confirmed .
:proj-a a af:Project ; schema:name "Proj A" ; af:source <https://example.com/> ; af:review af:Confirmed .
:proj-b a af:Project ; schema:name "Proj B" ; af:source <https://example.com/> ; af:review af:Confirmed .
:sk-a a af:Skill ; schema:name "Testing" ; af:source <https://example.com/> ; af:review af:Confirmed .

# Missing source + confidence below 0.7
:me af:owned :proj-a ~ e:bad-1 {|
  af:impact "Unsourced low-confidence claim." ;
  af:showsSkill :sk-a ;
  af:confidence 0.5 ;
  af:review af:Draft
|} .

# Public edge citing PrivateNotes + inverted valid time
:me af:led :proj-b ~ e:bad-2 {|
  af:impact "Leaked private note." ;
  af:showsSkill :sk-a ;
  af:confidence 0.9 ;
  af:source af:PrivateNotes ;
  af:review af:Confirmed ;
  af:validFrom "2025"^^xsd:gYear ;
  af:validUntil "2022"^^xsd:gYear
|} .
`;

  const folio = createNodeAskFolio({
    graphTtl: badGraph,
    config: {
      subject: 'me',
      siteUrl: 'https://example.com',
      starters: ['Does not exist?'],
    },
  });

  const report = folio.validate();
  assert.equal(report.ok, false);
  const joined = report.errors.join('\n');
  assert.match(joined, /missing af:source/);
  assert.match(joined, /confidence 0\.5 < 0\.7/);
  assert.match(joined, /PrivateNotes/);
  assert.match(joined, /validFrom .* after af:validUntil/);
  assert.match(joined, /failed gate/);
});
