import copy
import json
import time
import unittest
from prototype import digest, fixture, frontier, verify

class Verification(unittest.TestCase):
    def test_design_freeze_and_real_quantity_comparison(self):
        design, baseline, improved = fixture()
        before = digest(design)
        a, b = verify(design, baseline), verify(design, improved)
        self.assertEqual((a["stockCount"], b["stockCount"]), (2, 1))
        self.assertEqual(a["installed"], b["installed"])
        self.assertEqual(digest(design), before)
        changed = copy.deepcopy(design)
        changed["layouts"][0]["offset"][0] = 1
        with self.assertRaisesRegex(ValueError, "frozen design"):
            verify(changed, improved)

    def test_duplicate_demand_and_offcut_consumption(self):
        design, _, plan = fixture()
        plan["stocks"][0]["partition"][1]["requiredId"] = "layout:component-1"
        with self.assertRaisesRegex(ValueError, "duplicate demand"):
            verify(design, plan)
        _, _, plan = fixture()
        plan["consumedOffcutIds"] = ["rest", "rest"]
        with self.assertRaisesRegex(ValueError, "consumed twice"):
            verify(design, plan)

    def test_overlap_and_area_gap_rejected(self):
        design, _, plan = fixture()
        plan["stocks"][0]["partition"][1]["rect"][0] = 100
        with self.assertRaisesRegex(ValueError, "overlapping"):
            verify(design, plan)
        _, _, plan = fixture()
        plan["stocks"][0]["rect"][2] = 401
        with self.assertRaisesRegex(ValueError, "conserved"):
            verify(design, plan)

    def test_area_only_matching_and_material_mismatch_rejected(self):
        design, _, plan = fixture()
        plan["stocks"][0]["partition"][0]["rect"] = [0, 0, 300, 200]
        with self.assertRaisesRegex(ValueError, "shape congruence"):
            verify(design, plan)
        _, _, plan = fixture()
        plan["stocks"][0]["material"] = {"batch": "other"}
        with self.assertRaisesRegex(ValueError, "incompatible"):
            verify(design, plan)

    def test_unknown_metrics_and_design_gate_before_pareto(self):
        def c(id, stock, cuts, accepted=True):
            return dict(id=id, comparisonKey="fixed-snapshot-policy", designAccepted=accepted,
                        receiptVerified=True, metrics=dict(stock=stock, cuts=cuts))
        candidates = [c("A", 10, 5), c("B", 9, 8), c("C", 12, 9), c("bad-design", 1, 1, False), c("unknown", None, 0), c("invalid-negative", -1, 0)]
        self.assertEqual(frontier(candidates, ["stock", "cuts"]), ["A", "B"])
        self.assertEqual(frontier(candidates, ["stock"], {"cuts": 6}), ["A"])
        candidates.append({**c("other", 1, 1), "comparisonKey": "other-policy"})
        with self.assertRaisesRegex(ValueError, "incomparable"):
            frontier(candidates, ["stock"])

if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(Verification)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    design, baseline, improved = fixture()
    start = time.perf_counter()
    for _ in range(10000):
        verify(design, improved)
    print(json.dumps(dict(iterations=10000, elapsedMs=round((time.perf_counter()-start)*1000, 2),
        scope="repeated two-piece receipt verification, not packing or browser benchmark",
        baseline=verify(design, baseline), multiPiecePlan=verify(design, improved)), sort_keys=True))
    raise SystemExit(not result.wasSuccessful())
