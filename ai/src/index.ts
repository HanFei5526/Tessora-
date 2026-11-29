import type { DesignIntent, DesignSnapshot, EvidenceRef, Id, ToolDefinition } from '@tessora/contracts';

export interface DesignTools {
  readContext: ToolDefinition<{ snapshotId: Id }, DesignSnapshot>;
  analyze: ToolDefinition<DesignIntent, readonly EvidenceRef[]>;
  propose: ToolDefinition<DesignIntent, { readonly previewId: Id }>;
}
