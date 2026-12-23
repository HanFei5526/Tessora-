import { computeFloorplanEditDiff, createFlywheelCollector, type FlywheelTelemetryEvent } from '@tessora/ai';
import type { FloorPlan, FloorPlanProposal } from '@tessora/contracts';

const key = 'tessora.floorplan.feedback.v1';
const buffer = createFlywheelCollector(200);
try {
  const data = localStorage.getItem(key);
  if (data && data.length < 500000) for (const line of data.split('\n')) buffer.record(JSON.parse(line));
} catch {
  /* Storage may be unavailable or corrupt. */
}

export function recordFeedback(event: FlywheelTelemetryEvent) {
  buffer.record(event);
  try {
    localStorage.setItem(key, buffer.toJsonl());
  } catch {
    /* Remain usable in memory. */
  }
}

export function exportFeedback() {
  const url = URL.createObjectURL(new Blob([buffer.toJsonl()], { type: 'application/x-ndjson' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'floorplan-feedback.jsonl';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Follow immutable plan snapshots across edits and undo without storing a project identifier.
const origins = new WeakMap<FloorPlan, FloorPlanProposal>();
export function rememberProposal(plan: FloorPlan, q: FloorPlanProposal) {
  origins.set(plan, q);
}
export function trackEdit(before: FloorPlan, after: FloorPlan) {
  const q = origins.get(before);
  if (!q || after === before || origins.has(after)) return;
  origins.set(after, q);
  try {
    const diff = computeFloorplanEditDiff(q, after);
    if (JSON.stringify(diff) !== JSON.stringify(computeFloorplanEditDiff(q, before))) recordFeedback(diff);
  } catch {
    /* An incomplete CAD draft must remain editable. */
  }
}
