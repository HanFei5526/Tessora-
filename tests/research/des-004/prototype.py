"""Isolated receipt verifier/comparator. Integer-mm rectangles only, no cutting solver."""
import copy
import hashlib
import json
import math


def digest(design):
    return hashlib.sha256(json.dumps(design, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def area(rect):
    if len(rect) != 4 or any(type(v) is not int for v in rect) or rect[2] <= 0 or rect[3] <= 0:
        raise ValueError("integer positive rectangle required")
    return rect[2] * rect[3]


def verify(design, plan):
    if plan["designDigest"] != digest(design):
        raise ValueError("frozen design changed")
    if plan["policy"] != design["policy"]:
        raise ValueError("different processing/inventory policy")
    requirements = {r["id"]: r for r in design["requirements"]}
    if len(requirements) != len(design["requirements"]):
        raise ValueError("duplicate requirement")
    stocks = {s["id"]: s for s in plan["stocks"]}
    if len(stocks) != len(plan["stocks"]):
        raise ValueError("duplicate stock")
    consumed = plan.get("consumedOffcutIds", [])
    if len(consumed) != len(set(consumed)):
        raise ValueError("offcut consumed twice")
    assigned = set()
    totals = dict(installed=0, kerf=0, reusable=0, waste=0)
    for stock in stocks.values():
        source_area = area(stock["rect"])
        records = stock["partition"]
        record_ids = [r["id"] for r in records]
        if len(record_ids) != len(set(record_ids)):
            raise ValueError("duplicate fragment")
        total = 0
        for i, record in enumerate(records):
            rect = record["rect"]
            value = area(rect)
            x, y, w, h = rect
            sx, sy, sw, sh = stock["rect"]
            if x < sx or y < sy or x+w > sx+sw or y+h > sy+sh:
                raise ValueError("outside source")
            for old in records[:i]:
                ox, oy, ow, oh = old["rect"]
                if min(x+w, ox+ow) > max(x, ox) and min(y+h, oy+oh) > max(y, oy):
                    raise ValueError("overlapping source geometry")
            kind = record["kind"]
            if kind not in totals:
                raise ValueError("unknown terminal class")
            total += value
            totals[kind] += value
            if kind == "installed":
                key = record["requiredId"]
                if key not in requirements or key in assigned:
                    raise ValueError("missing or duplicate demand assignment")
                requirement = requirements[key]
                if stock["material"] != requirement["material"]:
                    raise ValueError("incompatible material/batch/direction policy")
                angle = record.get("rotation", 0)
                if angle not in requirement["allowedRotations"] or angle not in (0, 90):
                    raise ValueError("rotation forbidden or unsupported")
                expected = requirement["size"] if angle == 0 else requirement["size"][::-1]
                if list(rect[2:]) != list(expected):
                    raise ValueError("area is not shape congruence")
                assigned.add(key)
        if total != source_area:
            raise ValueError("source area not conserved")
    if assigned != set(requirements):
        raise ValueError("unfulfilled installed demand")
    return dict(stockCount=len(stocks), **totals)


def frontier(candidates, objectives, upper_limits=None):
    """All objectives minimized; caller chooses explicit objectives/epsilon bounds."""
    if not objectives or len(set(objectives)) != len(objectives):
        raise ValueError("explicit distinct objectives required")
    if any(type(v) not in (int, float) or not math.isfinite(v) or v < 0 for v in (upper_limits or {}).values()):
        raise ValueError("finite nonnegative explicit limits required")
    eligible = []
    comparison_key = None
    for candidate in candidates:
        key = candidate["comparisonKey"]
        if comparison_key is not None and key != comparison_key:
            raise ValueError("incomparable scope/version/objective evidence")
        comparison_key = key
        if not candidate["designAccepted"] or not candidate["receiptVerified"]:
            continue
        values = candidate["metrics"]
        keys = set(objectives) | set(upper_limits or {})
        if any(type(values.get(k)) not in (int, float) or not math.isfinite(values[k]) or values[k] < 0 for k in keys):
            continue  # unknown is never silently treated as zero
        if any(values[k] > bound for k, bound in (upper_limits or {}).items()):
            continue
        eligible.append(candidate)
    return [a["id"] for a in eligible if not any(
        all(b["metrics"][k] <= a["metrics"][k] for k in objectives)
        and any(b["metrics"][k] < a["metrics"][k] for k in objectives) for b in eligible)]


def fixture():
    material = dict(spec="400x300", thickness=10, batch="A", direction="fixed")
    design = dict(policy="synthetic-zero-kerf-v1", layouts=[dict(id="layout", offset=[0, 0], angle=0)], requirements=[
        dict(id="layout:component-1", size=[200, 300], material=material, allowedRotations=[0]),
        dict(id="layout:component-2", size=[200, 300], material=material, allowedRotations=[0])])
    improved = dict(designDigest=digest(design), policy=design["policy"], stocks=[dict(id="stock-1", rect=[0, 0, 400, 300], material=material, partition=[
        dict(id="piece-1", kind="installed", requiredId="layout:component-1", rect=[0, 0, 200, 300]),
        dict(id="piece-2", kind="installed", requiredId="layout:component-2", rect=[200, 0, 200, 300])])])
    baseline = copy.deepcopy(improved)
    baseline["stocks"] = []
    for index in (1, 2):
        baseline["stocks"].append(dict(id=f"stock-{index}", rect=[0, 0, 400, 300], material=material, partition=[
            dict(id=f"installed-{index}", kind="installed", requiredId=f"layout:component-{index}", rect=[0, 0, 200, 300]),
            dict(id=f"rest-{index}", kind="reusable", rect=[200, 0, 200, 300])]))
    return design, baseline, improved
