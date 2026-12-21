// Built-in, dependency-free workflow templates. No commands run and no data
// is collected here; callers can stage an editable draft for manual approval.
const source = `
# orientation
repo-tour|Repository tour|Map the entry points and walk a representative use case across modules;Separate production code, generated files and test fixtures|A reading order with paths and the purpose of each stop
entrypoint-trace|Entry-point trace|Trace argument or request handling from the entry point to its final side effect;Record each error and cancellation boundary|A call-chain diagram and pointers for debugging
dependency-map|Dependency map|Identify inward and outward dependencies for the named component;Separate build-time, runtime and optional edges|A dependency table with change risks
config-precedence|Configuration precedence|Follow defaults, files, environment and flags through the implementation;Work two conflicting examples through the actual merge order|A precedence table with deterministic examples
feature-lifecycle|Feature lifecycle|Trace how the feature initializes, updates and shuts down;Identify when ownership moves between components|A lifecycle checklist with cleanup points
data-flow|Data-flow map|Follow one datum through decoding, validation, transformation and persistence;Track where its type or shape changes|A field-by-field flow table
extension-points|Extension points|Locate existing interfaces, events and registration mechanisms;Compare adding a plugin, adapter or core change without implementing any|An extension proposal with trade-offs and example locations
glossary|Codebase glossary|Extract domain terms used in the code and compare similarly named terms;Prefer definitions grounded in observable behavior|An alphabetized glossary with code references
runtime-modes|Runtime mode comparison|Identify modes and the inputs that select them;Compare visible behavior, side effects and unsupported combinations|A capabilities matrix with default behavior
smallest-change|Smallest change location|Find all places that could fulfill the requested change;Prefer the narrowest patch that preserves existing contracts|A ranked list of insertion points and the recommended patch scope
# diagnosis
first-divergence|Find first divergence|State the expected and observed behavior in comparable terms;Trace forward to the first value or state that differs, labeling unverified guesses|A short causal trace and one decisive next check
failure-triage|Failure triage|Classify each supplied failure by layer and likelihood of shared cause;Order next checks by cost and how much uncertainty they remove|A triage table with owner, next check and supporting evidence
stacktrace-walk|Read a stack trace|Separate application frames from runtime and dependency frames;Identify the nearest meaningful caller and reconstruct its preconditions|An annotated stack and the likely invariant to inspect
flaky-test|Flaky test diagnosis|Compare evidence for ordering, time, randomness and shared state;Design a deterministic test that isolates the leading hypothesis|A hypothesis matrix and one proposed deterministic replacement
timeout-diagnosis|Timeout diagnosis|Trace where the deadline originates and whether work observes cancellation;Distinguish time spent waiting from time actively running|A timing timeline and a narrowly scoped measurement plan
missing-output|Missing output|Trace the expected result to actual display, logging or flush calls;Check quiet flags and swallowed errors before assuming no work ran|A failure tree and an observable end-to-end check
resource-leak|Resource lifecycle diagnosis|Inventory listeners, timers, file handles and temporary data along success and error paths;Match each acquisition with its guaranteed cleanup|A lifecycle table and a repeat-run regression check
memory-triage|Memory triage|Separate retained objects from allocation churn and normal caching;Describe a bounded workload and the counters that distinguish them|A measurement plan with suspected retention paths
race-condition|Race diagnosis|Write a timeline for simultaneously running operations;Identify a synchronization invariant and a deterministic scheduler-based test|An interleaving diagram and one regression test outline
encoding-triage|Encoding and locale triage|Identify all conversions between bytes, text and display width;Check invalid sequences, line endings and locale dependence in fixtures|A conversion map and minimal cross-platform examples
# tests
unit-boundary|Unit boundary cases|Derive accepted, rejected and boundary values from the actual contract;Test the public outcome without pinning private implementation details|A prioritized cases table and proposed unit tests
integration-seam|Integration seam test|Pick a real boundary between components and define its minimal fixture;Use real serialization or parsing where it matters and fake only external services|An integration test design with setup and teardown
contract-fixture|Contract fixture|Extract request and response guarantees separately from examples;Make a fixture for compatibility and one for incompatible changes|A consumer-producer contract fixture and expected failures
failure-injection|Failure path test|Find named dependency failures and test the user-visible result and cleanup;Use local deterministic stubs rather than real outages|Failure-injection cases with assertions
property-cases|Property-based test design|Identify invariants, round trips or idempotence worth checking;Specify bounded generators, a fixed seed and shrinkable counterexamples|Runnable property-test ideas with invariants and seed handling
snapshot-audit|Snapshot test audit|Identify snapshots that assert valuable stable structure;Separate volatile fields and propose focused assertions for semantic changes|A keep, normalize or replace list with rationale
clock-fixture|Deterministic clock fixture|Find deadline, interval and timezone assumptions;Design controllable clock advancement at exact boundaries|A fixture plan covering before, at and after critical times
parser-matrix|Parser test matrix|List accepted and rejected syntax, quoting, escaping and incomplete inputs;Add well-formed round trips and input limits without using live payloads|A compact table of inputs and expected parse results
terminal-smoke|Terminal smoke test|Exercise the executable through a real or simulated terminal;Verify key bindings, resize, noninteractive output and terminal mode restoration|A repeatable PTY smoke-test sequence
test-speed|Reduce test runtime|Separate setup cost, serial bottlenecks and unnecessary integration work;Keep coverage intact while suggesting measurable fixture changes|A speedup proposal with a baseline and acceptance criteria
# review
change-review|Review the change|Inspect the supplied change for correctness regressions and missing tests;Prioritize evidenced findings, not stylistic preferences|A severity-ordered review with concrete file references
compatibility-review|Compatibility review|Identify callers affected by changed inputs, outputs and defaults;Compare old and new behavior for a representative unsupported and supported client|A compatibility table and migration flags if needed
error-review|Error quality review|Identify errors that lose their cause, context or actionable next step;Compare messages for operators, developers and end users|A message review with before and after examples
state-review|State invariant review|Identify valid states and allowed transitions;Check cancellation, reentry and partial updates against the invariant|An invariant list and transitions needing tests
api-review|API ergonomics review|Compare naming, types and parameter order with neighboring APIs;Identify ambiguous options and impossible states|A ranked API review with suggested signatures
test-review|Review test strength|Find over-mocked behavior, ineffective assertions and skipped failure cases;Separate observable guarantees from implementation details|A case-coverage review and the highest-value missing test
privacy-review|Privacy boundary review|Identify data collected, retained or sent at each interface;Check minimization, user visibility and whether previews match what is transmitted|A local data-handling review and concrete defensive fixes
accessibility-review|Accessibility review|Walk the feature with keyboard-only interaction and constrained layouts;Review focus order, labels, contrast and reduction of motion|An accessibility findings list and manual validation steps
upgrade-review|Upgrade readiness review|Inspect changed dependencies or runtime requirements and resulting install paths;Identify compatibility checks, pinning and rollback options|An upgrade sign-off checklist with still-open risks
semantic-diff|Semantic diff|Separate moves and formatting from externally visible effects;Describe old and new outcomes for the same representative input|A behavior-first summary with meaningful diff anchors
# refactor
extract-function|Extract a function|Find the smallest stable unit with an explicit input and output;Preserve error behavior and use a test to pin the existing contract|A proposed extraction and minimal calling changes
extract-module|Extract a module|Identify a coherent boundary with fewer cross-file dependencies;Check initialization order and public exports after the extraction|A module outline and a safe sequence of moves
remove-duplication|Remove repeated logic|Compare duplicated code for intentional differences before merging;Choose whether to share a helper, normalize data or leave branches separate|A duplication map and one recommended refactor
dependency-inversion|Invert a dependency|Locate construction and use of the concrete dependency;Propose a narrow injectable contract that preserves the default behavior|An interface sketch and a migration order
normalize-errors|Normalize errors|Separate typed failures from unexpected runtime errors;Preserve original causes while making boundaries consistent|An error taxonomy and staged conversions
simplify-conditionals|Simplify conditionals|Turn nested predicates into a truth table;Eliminate redundant tests without altering the order of effects|A simplified control flow and tests for distinct branches
immutable-updates|Safer state updates|Identify which changes currently mutate shared data;Model one atomic update and compare copying costs to current behavior|A proposed update shape and invariants to test
eliminate-global|Reduce global state|Find readers, writers and test contamination around a singleton;Place ownership at a lifecycle boundary and pass only needed references|An ownership map and incremental migration plan
deprecation-window|Replace a deprecated API|Find actual callers and verify a compatible replacement;Offer a sequence that preserves behavior while moving consumers|A compatibility shim plan and removal criteria
coupling-cut|Reduce coupling|List side effects and imports that prevent independent changes;Propose the smallest stable boundary and identify migration order|A before and after dependency sketch
# design
architecture-record|Architecture decision record|Capture the problem and constraints without prejudging the solution;Compare viable choices including doing nothing with consequences|A concise ADR with decision, rationale and reversal conditions
feature-slice|Vertical feature slice|Choose the smallest path that reaches a user-visible outcome;Defer abstractions and list the edges that make the slice safe|A delivery slice, deferred scope and acceptance examples
interface-shape|Define an interface|List callers and guarantees before choosing types;Express optionality and failures in ways consumers can distinguish|An interface sketch with correct and incorrect usage
model-domain|Domain state model|Identify entities and their identifiers and business invariants;Separate commands, events and derived views|A domain model table and example transitions
choose-storage|Choose a storage strategy|Compare size, consistency, migration and access patterns;Evaluate the current approach as a baseline|A storage trade-off table and a migration trigger
rollout-plan|Feature rollout plan|Identify an opt-in cohort and measurable success or failure signal;Keep rollback reversible and verify old and new versions coexisting|A staged rollout checklist with rollback conditions
extension-contract|Plugin contract|Define registration, capabilities, lifecycle and resource ownership;Set clear boundaries for untrusted plugin data and external side effects|A narrow versioned plugin contract with example interfaces
operational-limits|Define operating limits|Estimate safe limits for inputs, work queues and output;Design informative failures and a strategy for adjusting limits|A limits table with defaults and validation checks
decision-spike|Bounded technical spike|State what evidence would change the design decision;Propose the smallest reversible local prototype and explicit time box|A spike plan with decision criteria, not implementation claims
cross-platform-design|Cross-platform design|Separate portable behavior from terminal, filesystem and process adapters;Define graceful degradation and what needs native verification|An adapter matrix and test targets
# docs
readme-first-run|README first run|Verify prerequisites, exact install command and a useful first invocation against the supplied code;Distinguish tested environments from compatibility targets|A concise README quickstart with expected output
reference-page|Command reference page|List real syntax, parameters, defaults and state-changing effects;Provide one short example and one common diagnostic per command family|A reference entry that can be pasted into docs
changelog-entry|Changelog entry|Group user-visible changes into additions, fixes and breaks;Avoid calling unverified targets supported and note required actions|A release-note block in plain language
migration-guide|Migration guide|Compare old and new commands, configuration and data formats;Include preflight, verification and an undo path|A migration guide with exact examples
troubleshooting-page|Troubleshooting page|Start from observable symptoms and exact error messages;Put cheap reversible checks before reinstalling or clearing state|A symptom-to-action table with escalation details
developer-setup|Contributor setup guide|Identify actual runtime and test prerequisites from files;Specify clean checkout, quick tests and expected output without secrets|A once-through newcomer guide
code-examples|Executable examples|Pick common workflows that exercise real public interfaces;Specify example inputs and assertions that keep docs from drifting|Small reproducible examples and expected results
documentation-audit|Documentation drift audit|Compare supplied documentation claims against source and tests;Mark stale syntax, missing caveats and guarantees without evidence|An issue list with corrected wording
support-reply|Technical support reply|Use the supplied user symptom and separate facts from assumptions;Give the shortest safe diagnostic command with a decision tree|A concise reply with follow-up criteria
inline-comments|Improve code comments|Find comments that describe out-of-date mechanics or skip reasoning;Prefer comments on invariants, surprises and non-obvious trade-offs|Suggested comment changes only where they add information
# git
commit-plan|Split work into commits|Group changes by independently reviewable intent;Account for order-sensitive migrations and test-only prerequisites|A commit sequence with scope and validation per step
commit-message|Draft a commit message|Describe the observed behavior change rather than filenames;Include an explanatory body for non-obvious trade-offs|A subject and optional body grounded in the supplied diff
pr-summary|Pull request summary|Explain the user-facing motivation and key code choices;Separate actually run tests from proposed follow-up verification|A PR description with risks and tests
conflict-plan|Merge conflict plan|Compare the common base to each side's intent;Identify merge choices that preserve both guarantees where possible|A file-by-file resolution plan and focused tests
bisect-plan|Git bisect plan|Define a deterministic good and bad signal from the observed regression;Make a safe local search plan without assuming every revision builds|A bisect outline with skip behavior and cleanup
history-explanation|Explain a historical change|Follow supplied commit history, linked code and changed invariants;Separate what the commits show from speculation about motives|A timeline with references and remaining questions
branch-sync|Synchronize a branch safely|Compare merge and rebase effects for the current branch;Avoid rewriting shared history and describe how to inspect clean state|A safe sync decision and verification checklist
release-notes-from-diff|Release notes from a Git range|Group meaningful commits by user impact;Identify repeated or reverted changes so they are not double-counted|A release-note draft and source range
staged-patch-review|Review a staged patch|Identify unrelated files, secrets or generated artifacts in the supplied staged diff;Check the test expectation for the intended patch only|A staged review with keep or remove recommendations
ignore-rules|Review ignore rules|Map tracked, ignored and intentionally included files;Explain rule precedence and avoid broad patterns that hide source changes|An ignore policy proposal with example paths
# performance
baseline-plan|Performance baseline|Choose a stable workload representing an actual user path;Record warm-up, sample count, hardware and measured metrics|A repeatable baseline recipe and uncertainty notes
cold-start|Cold-start time|Identify work before the first useful output;Distinguish module loading, blocking I/O and avoidable startup tasks|A startup timeline and optimization priorities
bundle-size|Package footprint|Identify installed artifacts and runtime dependencies from package metadata;Separate compressed size, unpacked size and optional tools|A size breakdown and legitimate reduction options
slow-loop|Find hot-loop costs|Estimate work per iteration and volume on real inputs;Profile before changing iteration strategy or adding complexity|A candidate list with measurement and regression checks
cache-plan|Bounded cache design|Choose the key, invalidation trigger, memory cap and lifetime;Compare recomputation to cache costs on a representative workload|A cache proposal with freshness and eviction tests
stream-large-data|Stream large inputs|Identify whole-buffer reads and copies and where ordering matters;Propose bounded chunks and verify backpressure and partial input|A streaming plan with peak-memory acceptance criteria
batch-operations|Batch operations|Identify repeated work where batching preserves ordering and result semantics;Compare batching overhead, max batch size and failure behavior|A batching proposal with measurable benefit and tests
latency-budget|Latency budget|Allocate a target across input processing, local work and external waits;Define useful partial feedback and cancellation at deadline|A latency allocation table and measurement plan
ui-redraw|Terminal redraw optimization|Find redraw triggers, frame coalescing and unnecessary wide writes;Preserve input responsiveness and accessibility of status changes|A measurement plan and redraw budget
compare-benchmarks|Compare benchmark results|Normalize environment and workload across supplied results;Discuss distribution and regression uncertainty rather than one lucky run|A benchmark comparison and explicit no-conclusion cases
# data
schema-evolution|Schema evolution|Compare existing and proposed field shapes and identify compatibility guarantees;Plan readers and writers for the period when both formats exist|An evolution plan with old, new and mixed fixtures
validate-records|Validate records|Distinguish shape checks from domain rules and policy;Design useful rejection messages without logging the rejected private input|A field rule table and boundary examples
json-roundtrip|JSON round-trip contract|Compare encoded and decoded forms for missing, null and unknown fields;Specify which ordering or number precision differences are allowed|A round-trip fixture matrix and expected invariants
numeric-precision|Numeric precision review|Identify where units, rounding or integer range change;Use clear boundary examples that distinguish correct calculation from display|A numeric contract and pinpointed regression cases
deduplication-plan|Data deduplication plan|Define identity, normalization and collision handling;Preserve ordering and define what happens when two versions disagree|A deduplication algorithm proposal and conflict examples
import-preview|Design an import preview|Separate parsing and validation from writing changes;Give a useful dry-run summary and clear handling of invalid rows|An import workflow with preview and idempotence checks
export-format|Design an export format|Define stable column or field ordering, escaping and encoding;Avoid including unsupplied sensitive fields or unnecessary internal metadata|A format spec and two examples
aggregation-check|Check aggregation logic|Identify the grouping key and denominator for each metric;Work small hand-computed examples with blanks, duplicates and empty groups|An aggregation validation worksheet
date-time-review|Date and time semantics|Separate instants, local dates and durations;Check DST, leap-day, timezone and formatting contracts with isolated fixtures|A time semantics table and edge tests
pagination-contract|Pagination contract|Compare cursor and offset behavior under insertions and deletions;Define stable ordering and end-of-data signaling|A pagination design with tests for duplicates and gaps
# cli
command-naming|CLI command naming|Review verbs, nouns and shortcut discoverability against existing commands;Avoid names that resemble destructive actions when behavior is read-only|A naming recommendation with usage examples
exit-status|Exit status contract|Separate success, user cancellation, invalid input and operational failures;Check that diagnostics go to the right stream|An exit code table with shell-friendly examples
argument-precedence|CLI argument resolution|Compare flags, environment, config and implied defaults;Include empty values, repeated flags and explicit false cases|A precedence specification and argv test fixtures
interactive-fallback|Noninteractive fallback|Identify behavior that depends on TTY, width or cursor control;Design equivalent script-friendly output and identify cases needing explicit flags|A TTY and non-TTY parity table
completion-design|Completion design|Map expected tokens at each point in the grammar;Avoid reading secrets or making requests while constructing candidates|A completion grammar and tests for partial entries
terminal-width|Narrow terminal layout|Locate width-dependent elements and overflow;Check wide characters, combining marks, wrapping and cursor visibility|A small-screen layout checklist with sample widths
config-diagnostics|Configuration diagnostic design|Identify missing prerequisites, conflicting values and unsupported settings;Make diagnostics actionable without revealing secrets|A proposed doctor output and sample fixes
batch-mode|Design a batch mode|Specify machine-readable input and useful stable output;Handle partial failures explicitly and separate diagnostic streams|A batch mode contract and fixtures
progress-design|Progress and cancellation UI|Distinguish determinate from indeterminate work and show the actual stage;Ensure terminal restoration after success, cancellation and errors|A progress-state diagram and termination checks
command-reference-check|Check command documentation|Match commands and examples against the currently implemented parser and help;Identify undocumented options and examples that bypass the default safeguards|A discrepancy list and precise edits
# platform
windows-paths|Windows path behavior|Check drive-letter, separator, quoting and case assumptions;Distinguish filesystem path joins from URL operations|A Windows path fixture matrix and safe adapter proposals
unix-permissions|Unix file permissions|Check file creation modes, directory traversal, ownership and executable bits;Ensure restricted paths produce clear errors without widening permissions|A permissions matrix and native test commands
mobile-terminal|Mobile terminal behavior|Check constrained width, Android filesystem paths and keyboard limitations;Ensure essential actions do not require unavailable function keys|A Termux validation script outline and fallback map
shell-quoting|Shell quoting portability|Identify values that require quoting across POSIX shells and PowerShell;Prefer argv interfaces over interpolated shell strings|A quoting table for representative inputs
binary-discovery|Executable discovery|Define search precedence from explicit path to PATH and optional platform defaults;Make absence, wrong version and permission failure separately diagnosable|A binary discovery contract and fixtures
node-matrix|Node runtime matrix|Identify source syntax and platform APIs that set the minimum runtime;Pin verification around the oldest supported and current LTS versions|A runtime matrix with commands and expected results
line-ending-policy|Line endings and encoding|Find where text is read, written or compared;Separate checked-in bytes from normalized comparison inputs|A normalization policy and LF/CRLF fixtures
symlink-policy|Symlink boundary policy|Map path resolution and approved workspace boundaries;Check that symlinks are handled without crossing that workspace|A boundary specification and local filesystem tests
ci-platform-matrix|Platform CI matrix|Balance representative native systems, architecture coverage and job cost;Separate full suites from smoke checks and label simulated coverage|A proposed matrix and stop-ship failures
package-manager-fallback|Package manager fallback|Compare expected installation paths, permission models and offline behavior;Explain when a fallback is valid and how to verify the resulting executable|A compatibility guide with verified versus proposed steps
# release
version-choice|Choose a version bump|Compare intended changes with documented public contracts;Classify breaking, additive and corrective changes separately|A version recommendation with rationale
package-artifact-review|Package artifact review|Check the named package archive contents and entry points against intended public files;Flag accidental secrets, fixtures or unnecessary assets without printing contents|An artifact acceptance checklist and findings
clean-install-proof|Clean installation proof|Design a fresh-prefix installation using public access and isolated config;Verify version, executable path and a no-network diagnostic after installation|A repeatable smoke script outline and success criteria
offline-install|Offline installation proof|Identify which assets must already be present and whether dependencies can be resolved offline;Test missing artifact and mismatched checksum diagnostics|An offline install checklist and failure messages
release-go-no-go|Release readiness sign-off|Check verification evidence across chosen transports and runtime targets;Separate blockers from acceptable documented limitations|A go/no-go table and test references
publish-runbook|Publishing runbook|List version checks, package review and authorized publication prerequisites;Require clean smoke installation and note authentication handling without secrets|A release operator checklist and recovery steps
rollback-runbook|Release rollback plan|Identify immutable artifacts and supported ways to change the default version;Define customer notification, verification and when to issue a corrected version|A rollback decision tree with change boundaries
reproducible-build|Reproducible artifact plan|Separate metadata derived from source from nondeterministic timestamps or environment;Define two clean builds and exact comparison outputs|A minimal reproducibility checklist and diagnosis sequence
release-tag-check|Release tag consistency|Compare tag, package metadata, installed runtime version and release notes;Report mismatches rather than modifying an existing tag|A version consistency table and correction plan
release-platform-evidence|Document platform evidence|Separate native, virtualized, emulated and untested environments;Connect each support claim to a test and an acceptance condition|An evidence table suitable for release notes
# maintenance
dependency-update|Plan a dependency update|Inspect changelogs and supplied call sites for changed contracts;Prioritize the smallest update range that meets the goal and has verification|An upgrade plan and targeted regression tests
remove-dependency|Remove a dependency|Map actual behavior, optional features and transitive effects;Compare standard library replacements against the current edge-case behavior|A replacement decision and compatibility checks
dead-code-triage|Find unused code candidates|Distinguish static references from reflection, runtime loading and public exports;Look for decisive evidence before proposing deletion|A deletion candidate list with confidence and verification
support-matrix|Maintain a support matrix|Extract claims and associated native or simulated test evidence;Propose documenting limitations without claiming missing coverage|An updated support grid and gap list
tech-debt-sort|Sort technical debt|Estimate impact, frequency and rollback cost for each supplied concern;Prioritize based on observed harm rather than age or style|A ranked backlog and acceptance tests
ownership-map|Code ownership map|Map subsystems to active maintainers using only supplied records;Spot unowned interfaces and propose review coverage without inventing contributors|A responsibility matrix with unknowns called out
retire-feature|Retire an unused feature|Identify callers and migration choices before removal;Separate opt-out, deprecation and final removal, with criteria for each|A retirement plan with compatibility and communication steps
config-cleanup|Clean configuration safely|Identify outdated keys and overrides that may still serve callers;Recommend staged warning and removal with deterministic tests|A config migration checklist and fallback behavior
test-maintenance|Maintain test fixtures|Find stale, oversized or duplicate fixtures;Keep each fixture representative and verify documentation explaining non-obvious cases|A fixture cleanup plan with regression coverage
compatibility-debt|Prioritize compatibility debt|Compare existing fallback paths, their real usage evidence and maintenance costs;Separate proven legacy support from stale assertions|A keep, test or retire recommendation per fallback
# collaboration
ticket-to-plan|Convert a ticket into a plan|Extract acceptance conditions, dependencies and unknowns from the actual issue;Group work by testable milestones with smallest first|An implementation checklist with explicit out-of-scope items
task-sizing|Size a change|Separate known work from high-uncertainty discovery;Identify blocking decisions and give ranges rather than false precision|A scoped estimate and a first verification step
handoff-note|Write an engineering handoff|Summarize what exists, what was tried and which decision remains;Include actual test evidence and the next command or file to inspect|A compact handoff with enough context to resume
reproduce-report|Draft a reproducible bug report|Separate observed results from expectations and environment assumptions;Give a minimal local reproduction with sanitized inputs|A report with version, steps, result and impact
incident-writeup|Write a post-incident summary|Arrange supplied events in a verified timeline;Separate root cause, contributing factors and unconfirmed hypotheses|A blameless summary with follow-up acceptance criteria
decision-review|Review an engineering decision|Compare options using the user's stated priorities and constraints;Explain what evidence could overturn the recommendation|A decision comparison and one next check
onboarding-task|Design a first contributor task|Select a small real change with observable acceptance criteria;Name helpful files and safe commands without solving it in advance|A contributor-friendly issue with completion criteria
test-handoff|Prepare a QA handoff|Describe what changed and where users can see it;Provide deterministic cases plus high-risk interactions and known uncertainties|A QA brief differentiating new, regression and exploratory checks
project-update|Write an engineering update|Separate shipped work, active work and blockers;Focus on outcomes and decisions rather than a list of files edited|A short status update with one clear ask if needed
review-response|Respond to review feedback|Classify feedback by correctness, clarification and style;Draft short replies grounded in evidence and indicate which points need follow-up|A numbered response with changes or rationale
# observability
logging-plan|Logging design|Choose events that explain important lifecycle changes with few lines;Specify level, stable fields and what must never be logged|A structured logging contract and sample records
metrics-plan|Metrics design|Choose counters or histograms that answer an operational question;Cap label cardinality and distinguish missing data from zero|A metric table with units, dimensions and interpretation
trace-boundaries|Trace boundary design|Map stages where causal timing would reduce uncertainty;Choose identifiers that are not sensitive and define propagation across steps|A trace outline and sample span names
diagnostic-output|Diagnostic output audit|Inspect which prerequisites and environmental properties diagnostics report;Exclude secrets and replace ambiguous checks with actionable status|A diagnostic report design with privacy rules
error-budget|Define an error budget|Identify what constitutes an eligible event and meaningful failure;State how to handle low traffic, internal retries and unknown outcomes|A calculation specification with examples
health-checks|Design health checks|Separate readiness, liveness and dependency availability;Ensure checks do not trigger expensive work or expose internal details|A health probe contract and behavior table
progress-telemetry|Local progress measurements|Choose stage timestamps and counters to diagnose stalls without transmitting data;Specify bounded retention and opt-out behavior|A local-only progress summary design
alert-rules|Review alert rules|Evaluate volume, false alarms and actionability of each supplied signal;Propose aggregation and escalation based on user impact|An alert tuning plan with safe validation
redaction-tests|Redaction regression tests|Determine which values must never appear in reports or previews;Use synthetic sentinel values and match both obvious and nested representations|A fixture plan and assertions for safe representations
failure-taxonomy|Failure taxonomy|Group errors by whether operators can retry, repair configuration or need escalation;Map details safe to display and those that stay local|A concise error-class table and sample messages
`;

function buildCatalog(input) {
  const values = [];
  const ids = new Set();
  const categories = new Set();
  let category;
  for (const raw of input.trim().split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('# ')) {
      category = line.slice(2);
      if (!/^[a-z][a-z-]+$/.test(category) || categories.has(category)) {
        throw Error('Invalid workflow category: ' + category);
      }
      categories.add(category);
      continue;
    }
    const parts = line.split('|');
    const [id, title, checklist, output] = parts;
    if (!category || parts.length !== 4 || !/^[a-z][a-z0-9-]+$/.test(id) || ids.has(id) || !title || !output) {
      throw Error('Invalid or duplicate workflow: ' + id);
    }
    const steps = checklist.split(';').map(step => step.trim());
    if (steps.length !== 2 || steps.some(step => !step)) throw Error('Invalid checklist: ' + id);
    ids.add(id);
    values.push(Object.freeze({id, title, category, summary: output, steps: Object.freeze(steps), output}));
  }
  return {values: Object.freeze(values), categories: Object.freeze([...categories])};
}

const catalog = buildCatalog(source);
export const WORKFLOWS = catalog.values;
export const WORKFLOW_CATEGORIES = catalog.categories;
const byId = new Map(WORKFLOWS.map(workflow => [workflow.id, workflow]));

export function getWorkflow(id) {
  return typeof id === 'string' ? byId.get(id.trim().toLowerCase()) ?? null : null;
}

export function searchWorkflows(query = '', {category, limit = WORKFLOWS.length} = {}) {
  const q = String(query).trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  const scope = category ? String(category).trim().toLowerCase() : '';
  const count = Number.isFinite(limit) ? Math.min(WORKFLOWS.length, Math.max(0, Math.trunc(limit))) : WORKFLOWS.length;
  if (!count) return [];
  const ranked = [];
  for (const workflow of WORKFLOWS) {
    if (scope && workflow.category !== scope) continue;
    const label = (workflow.id.replaceAll('-', ' ') + ' ' + workflow.title).toLowerCase();
    const text = label + ' ' + workflow.category + ' ' + workflow.steps.join(' ').toLowerCase() + ' ' + workflow.summary.toLowerCase();
    if (!words.every(word => text.includes(word) || workflow.id.includes(word))) continue;
    const rank = workflow.id === q ? 100 : workflow.id.startsWith(q) && q ? 30 : words.reduce((n, word) => n + (label.includes(word) ? 2 : 1), 0);
    ranked.push({workflow, rank});
  }
  return ranked.sort((a, b) => b.rank - a.rank).slice(0, count).map(({workflow}) => workflow);
}

export function formatWorkflow(workflowOrId, task = '') {
  const workflow = getWorkflow(typeof workflowOrId === 'string' ? workflowOrId : workflowOrId?.id);
  if (!workflow) throw Error('Unknown workflow. Use /workflows to browse.');
  const scope = String(task).trim();
  return [
    'Workflow: ' + workflow.title,
    ...(scope ? ['', 'Task and context:', scope] : []),
    '',
    'Checklist:',
    ...workflow.steps.map((step, index) => (index + 1) + '. ' + step + '.'),
    '',
    'Deliverable: ' + workflow.output + '.',
    'Use only the provided context. State what is unverified and ask for the smallest missing excerpt when needed. Do not claim execution or changes you did not perform.',
  ].join('\n');
}
