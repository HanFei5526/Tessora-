import type { FacadeDirection, PlanShape, RoomRole, SpatialGrid, SpatialTopologyGraph, TopologyNode } from '@tessora/contracts';
export function validTopologyShape(value: unknown): value is SpatialTopologyGraph;
export function validSpatialGrid(value: unknown): value is SpatialGrid;
export function validFacade(value: unknown): value is FacadeDirection;
export function makeTopology(entry: FacadeDirection, shape: PlanShape, ids: string[], flags: string, targets?: Record<string, number | undefined>): SpatialTopologyGraph;
export function topologyNode(id: string, role: RoomRole, name: string, target: number): TopologyNode;
export function validSpatialIntent(value:unknown): value is import('@tessora/contracts').SpatialIntent;
