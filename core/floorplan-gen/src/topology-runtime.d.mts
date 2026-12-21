import type { FacadeDirection, PlanShape, RoomRole, SpatialTopologyGraph, TopologyNode } from '@tessora/contracts';
export function validTopologyShape(value: unknown): value is SpatialTopologyGraph;
export function validFacade(value: unknown): value is FacadeDirection;
export function makeTopology(entry: FacadeDirection, shape: PlanShape, ids: string[], flags: string, targets?: Record<string, number | undefined>): SpatialTopologyGraph;
export function topologyNode(id: string, role: RoomRole, name: string, target: number): TopologyNode;
