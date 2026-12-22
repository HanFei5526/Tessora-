import { describe, expect, it } from 'vitest';
import {
  deriveRealLayerDirectives,
  deriveSpatialIntent,
  generatePlanCandidates,
  parseResidentialProgram,
  parseSpatialConceptHint,
  reviewResidence,
} from '@tessora/floorplan-gen';

describe('AI-013 Three-Layer Spatial Intent -> Real-Layer Directives -> Multi-Concept Topology', () => {
  it('parses expressive spatial delight hints into structured SpatialIntent', () => {
    expect(parseSpatialConceptHint('120平三室两卫独栋，希望有居中岛核360度洄游感')).toBe('island-core');
    expect(parseSpatialConceptHint('130平独栋，希望入口有仪式感框景与画廊轴线')).toBe('axial-gallery');
    expect(parseSpatialConceptHint('135平三代同堂独栋，想要光缝和卧室互不打扰')).toBe('light-slit');
    expect(parseSpatialConceptHint('110平两室两卫独栋，极简大通厅去走廊')).toBe('service-poche');
    expect(parseSpatialConceptHint('150平三室两卫带花园庭院独栋')).toBe('courtyard-pavilion');

    const parsed = parseResidentialProgram('125平三室两卫独栋自建房，想要围绕岛核自由洄游的空间趣味');
    expect(parsed.spatialIntent?.primaryConcept).toBe('island-core');
  });

  it('produces genuinely distinct spatial concepts (not mirrors or door tweaks) on standard detached houses', () => {
    const candidates = generatePlanCandidates({
      buildingType: 'detached',
      areaM2: 125,
      bedrooms: 3,
      bathrooms: 2,
      traits: ['frequent-hosting'],
    });
    expect(candidates.length).toBeGreaterThanOrEqual(2);
    const concepts = new Set(candidates.map((c) => c.spatialConcept));
    expect(concepts.size).toBeGreaterThanOrEqual(2);
    for (const c of candidates) {
      expect(c.spatialConcept).toBeDefined();
      expect(c.conceptLabel).toBeTruthy();
      expect(c.spatialIntent).toBeDefined();
      expect(c.realLayerDirectives).toBeDefined();
      expect(c.topologyAudit?.ok).toBe(true);
    }
  });

  it('honors explicit user SpatialIntent concept choice as the lead candidate', () => {
    const island = generatePlanCandidates({
      ...parseResidentialProgram('115平两室两卫独栋自建房，希望有居中岛核360度洄游感'),
      areaM2: 115,
      bedrooms: 2,
      bathrooms: 2,
      buildingType: 'detached',
      traits: [],
    });
    expect(island.length).toBeGreaterThanOrEqual(2);
    expect(island[0].spatialConcept).toBe('island-core');

    const axial = generatePlanCandidates({
      ...parseResidentialProgram('130平三室两卫独栋自建房，想要南北通透的轴线画廊框景'),
      areaM2: 130,
      bedrooms: 3,
      bathrooms: 2,
      buildingType: 'detached',
      traits: ['sightline-order'],
    });
    expect(axial.length).toBeGreaterThanOrEqual(2);
    expect(axial[0].spatialConcept).toBe('axial-gallery');

    const lightSlit = generatePlanCandidates({
      ...parseResidentialProgram('135平三室两卫独栋自建房，三代同堂卧室互不打扰、要有东西光缝'),
      areaM2: 135,
      bedrooms: 3,
      bathrooms: 2,
      buildingType: 'detached',
      traits: ['multi-generational'],
    });
    expect(lightSlit.length).toBeGreaterThanOrEqual(2);
    expect(lightSlit[0].spatialConcept).toBe('light-slit');
  });

  it('applies Layer 2 RealLayerDirectives BEFORE geometry so kitchen aisle & stair acoustic separation pass cleanly', () => {
    const program = {
      buildingType: 'detached' as const,
      areaM2: 120,
      bedrooms: 2,
      bathrooms: 2,
      traits: ['frequent-hosting' as const],
    };
    const constraints = {
      courtyard: false,
      accessible: false,
      kitchen: 'default' as const,
      study: false,
      splitSuites: false,
      hosting: true,
      gallery: false,
    };
    const intent = deriveSpatialIntent(program, constraints);
    const directives = deriveRealLayerDirectives(program, constraints, intent);
    expect(directives.minKitchenAisleMm).toBeGreaterThanOrEqual(950);
    expect(directives.requireQuietBedroomFromStair).toBe(true);

    const candidates = generatePlanCandidates(program);
    expect(candidates.length).toBeGreaterThanOrEqual(2);
    const lead = candidates[0];
    const review = reviewResidence(lead);
    // Real-layer pre-constraints eliminate cramped kitchen aisle & stair-on-bedroom warnings on the lead scheme!
    expect(review.counter).toBeDefined();
    expect(review.warnings.some((w) => w.includes('厨房台面前约余'))).toBe(false);
    expect(review.warnings.some((w) => w.includes('楼梯与卧室共墙'))).toBe(false);
  });
});
