import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKFLOWS, WORKFLOW_CATEGORIES, getWorkflow, searchWorkflows, formatWorkflow,
} from '../lib/workflow-catalog.mjs';

test('workflow catalog has 150+ distinct workflows, each with a category and a task-specific checklist', () => {
  assert.ok(WORKFLOWS.length > 150);
  assert.ok(WORKFLOW_CATEGORIES.length >= 12);
  assert.equal(new Set(WORKFLOWS.map(workflow => workflow.id)).size, WORKFLOWS.length);
  assert.equal(new Set(WORKFLOWS.map(workflow => workflow.steps.join('\u0000'))).size, WORKFLOWS.length);
  assert.equal(new Set(WORKFLOWS.map(workflow => workflow.output)).size, WORKFLOWS.length);
  for (const workflow of WORKFLOWS) {
    assert.ok(WORKFLOW_CATEGORIES.includes(workflow.category));
    assert.match(workflow.id, /^[a-z][a-z0-9-]+$/);
    assert.ok(workflow.title.length >= 5);
    assert.ok(workflow.steps.every(step => step.length > 20));
    assert.ok(workflow.output.length > 20);
    assert.ok(Object.isFrozen(workflow));
    assert.ok(Object.isFrozen(workflow.steps));
  }
});

test('workflow lookup and search are case-insensitive, ranked and bounded', () => {
  assert.equal(getWorkflow(' UNIT-BOUNDARY ').id, 'unit-boundary');
  assert.equal(getWorkflow('unknown'), null);
  assert.equal(getWorkflow(null), null);
  assert.equal(searchWorkflows('unit-boundary')[0].id, 'unit-boundary');
  assert.equal(searchWorkflows('CLI argument', {category: 'cli'})[0].id, 'argument-precedence');
  assert.equal(searchWorkflows('release tag')[0].id, 'release-tag-check');
  assert.equal(searchWorkflows('report', {limit: 2}).length, 2);
  assert.equal(searchWorkflows('', {limit: 0}).length, 0);
  assert.ok(searchWorkflows('', {category: 'platform'}).every(workflow => workflow.category === 'platform'));
  assert.equal(searchWorkflows('', {category: 'does-not-exist'}).length, 0);
  assert.deepEqual(searchWorkflows('ngshvsu'), []);
  assert.equal(searchWorkflows().length, WORKFLOWS.length);
});

test('every workflow formats as an editable draft with bounded-context instructions', () => {
  for (const workflow of WORKFLOWS) {
    const draft = formatWorkflow(workflow, 'Inspect @src/main.js#L3-L9');
    assert.ok(draft.startsWith('Workflow: ' + workflow.title));
    assert.ok(draft.includes('Inspect @src/main.js#L3-L9'));
    assert.ok(draft.includes('1. ' + workflow.steps[0]));
    assert.ok(draft.includes('2. ' + workflow.steps[1]));
    assert.ok(draft.includes('Deliverable: ' + workflow.output));
    assert.ok(draft.includes('Use only the provided context.'));
    assert.equal(draft, formatWorkflow(workflow.id, 'Inspect @src/main.js#L3-L9'));
  }
  assert.throws(() => formatWorkflow('unknown'), /Unknown workflow/);
  assert.throws(() => formatWorkflow({id: 'unknown', title: 'Untrusted'}), /Unknown workflow/);
  assert.doesNotMatch(formatWorkflow('repo-tour'), /Task and context:/);
});
